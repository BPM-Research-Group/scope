import { memo, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NodeProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { format } from 'date-fns';
import { Pause, Play, Square } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Label } from '~/components/ui/label';
import { Slider } from '~/components/ui/slider';
import { Switch } from '~/components/ui/switch';
import BaseFileNode from '~/components/explore/file/BaseFileNode';
import { useExploreFlowStore } from '~/stores/exploreStore';
import { useStreamingStore } from '~/stores/streamingStore';
import { getStreamInfo } from '~/services/api';
import { useGetOcelObjectTypes } from '~/services/queries';
import { generateColorMap } from '~/lib/colors';
import { propagateMapDownstream, syncMatchingColorsGlobally } from '~/lib/explore/flowActions';
import { connectedMiners, runRequestOf } from '~/lib/explore/streaming';
import { FileNode } from '~/types/explore/nodes';

interface EventStreamConfig {
    /** Seconds for replaying the whole log. */
    replayDuration?: number;
    /** Replay as fast as possible. */
    maxSpeed?: boolean;
}

const formatDate = (date?: string | null) => {
    if (!date) return 'N/A';
    try {
        return format(new Date(date), 'yyyy-MM-dd HH:mm');
    } catch {
        return 'Invalid Date';
    }
};

/**
 * Replays an OCEL as a stream through the Online Miner nodes connected to it, all in one session
 * so that they see the same items in lockstep.
 */
const EventStreamNode = memo<NodeProps<FileNode>>((props) => {
    const { id, data } = props;
    const fileId = data.assets[0]?.id;
    const config = data as unknown as EventStreamConfig;
    const duration = config.replayDuration ?? 60;
    const maxSpeed = config.maxSpeed ?? false;

    const updateNodeData = useExploreFlowStore((s) => s.updateNodeData);
    const session = useStreamingStore((s) => s.sessions[id]);
    const { startSession, sendCommand, closeSession } = useStreamingStore.getState();

    const { data: info, isLoading } = useQuery({
        queryKey: ['streamInfo', fileId],
        queryFn: () => getStreamInfo(fileId),
        enabled: !!fileId,
    });

    useEffect(() => () => closeSession(id), [id, closeSession]);

    // Give every object type a color, as the OCEL File node does; the streaming nodes downstream
    // draw object types with these colors.
    const { data: objectTypes } = useGetOcelObjectTypes(fileId ?? null);
    const hasColorMap = Object.keys((data as { colorMap?: Record<string, string> }).colorMap ?? {}).length > 0;
    useEffect(() => {
        const names = objectTypes?.object_types?.map((ot) => ot.name) ?? [];
        if (hasColorMap || names.length === 0) return;
        const colorMap = generateColorMap(names);
        updateNodeData(id, { colorMap });
        setTimeout(() => {
            syncMatchingColorsGlobally(id);
            propagateMapDownstream(id, colorMap);
        }, 10);
    }, [objectTypes, hasColorMap, id, updateNodeData]);

    const isActive = session?.status === 'connecting' || session?.status === 'running' || session?.status === 'paused';

    const play = () => {
        const { nodes, edges } = useExploreFlowStore.getState();
        const miners = connectedMiners(id, nodes, edges);
        if (miners.length === 0) {
            toast.error('Connect at least one Online Miner to the Event Stream');
            return;
        }
        startSession(id, fileId, {
            runs: miners.map(runRequestOf),
            replay: { duration_seconds: maxSpeed ? 0 : duration },
        });
    };

    const progress = session?.total ? Math.min(100, (session.position / session.total) * 100) : 0;

    return (
        <BaseFileNode
            {...props}
            title="Event Stream"
            iconName="activity"
            handleOptions={[{ id: 'source', position: Position.Right, type: 'source' as const }]}
            dropdownOptions={[
                { label: 'Open File', action: 'openFileDialog' as const, icon: 'file' },
                { label: 'Set Custom Color', action: 'setCustomColor' as const, icon: 'palette' },
            ]}
        >
            {fileId && (
                <div className="mt-2 border-t pt-2 space-y-3">
                    <div className="flex flex-col gap-1">
                        <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">Time Range</p>
                        {isLoading ? (
                            <div className="h-8 animate-pulse bg-gray-100 rounded" />
                        ) : (
                            <div className="grid grid-cols-2 gap-2 text-[10px]">
                                <div className="flex flex-col">
                                    <span className="text-gray-400 font-medium">First Event</span>
                                    <span className="font-semibold truncate">{formatDate(info?.first_event)}</span>
                                </div>
                                <div className="flex flex-col text-right">
                                    <span className="text-gray-400 font-medium">Last Event</span>
                                    <span className="font-semibold truncate">{formatDate(info?.last_event)}</span>
                                </div>
                            </div>
                        )}
                        <p className="text-[10px] text-gray-400">{info?.event_count ?? 0} events</p>
                    </div>

                    {!isActive ? (
                        <div className="flex flex-col gap-2">
                            <div className="flex items-center justify-between">
                                <Label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
                                    Max Speed
                                </Label>
                                <Switch
                                    checked={maxSpeed}
                                    onCheckedChange={(checked) => updateNodeData(id, { maxSpeed: checked })}
                                />
                            </div>
                            {!maxSpeed && (
                                <>
                                    <div className="flex items-center justify-between">
                                        <p className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider">
                                            Replay Duration
                                        </p>
                                        <span className="text-[10px] font-bold bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded border border-blue-100">
                                            {duration}s
                                        </span>
                                    </div>
                                    <Slider
                                        value={[duration]}
                                        max={300}
                                        min={1}
                                        step={1}
                                        onValueChange={(value) => updateNodeData(id, { replayDuration: value[0] })}
                                        className="py-1 cursor-pointer nodrag"
                                    />
                                </>
                            )}
                            <Button size="sm" className="w-full bg-blue-600 hover:bg-blue-700 h-8 mt-1" onClick={play}>
                                <Play className="h-3 w-3 mr-1" /> Start Replay
                            </Button>
                            {session && (
                                <p
                                    className={`text-[10px] ${session.status === 'error' ? 'text-red-600' : 'text-gray-500'}`}
                                >
                                    {session.status === 'error'
                                        ? session.error
                                        : `Last replay ${session.status} at ${session.position} / ${session.total}`}
                                </p>
                            )}
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2 bg-slate-50 p-2 rounded border border-slate-200">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-1.5">
                                    <div
                                        className={`h-1.5 w-1.5 rounded-full ${session.status === 'paused' ? 'bg-amber-500' : 'bg-red-500 animate-pulse'}`}
                                    />
                                    <span className="text-[10px] font-bold text-slate-700 uppercase tracking-tight">
                                        {session.status === 'connecting'
                                            ? 'Connecting'
                                            : session.status === 'paused'
                                              ? 'Paused'
                                              : 'Live Stream'}
                                    </span>
                                </div>
                                <span className="text-[10px] font-mono font-bold text-blue-600">
                                    {session.position} / {session.total}
                                </span>
                            </div>
                            <div className="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden">
                                <div
                                    className="bg-blue-500 h-full transition-all duration-300 ease-out"
                                    style={{ width: `${progress}%` }}
                                />
                            </div>
                            <p className="text-[10px] text-slate-500">Event time: {formatDate(session.time)}</p>
                            <p className="text-[10px] text-slate-500">{session.runIds.length} miner(s) connected</p>
                            <div className="grid grid-cols-2 gap-1">
                                {session.status === 'paused' ? (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 text-[10px]"
                                        onClick={() => sendCommand(id, { command: 'resume' })}
                                    >
                                        <Play className="h-3 w-3 mr-1" /> Resume
                                    </Button>
                                ) : (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7 text-[10px]"
                                        disabled={session.status === 'connecting'}
                                        onClick={() => sendCommand(id, { command: 'pause' })}
                                    >
                                        <Pause className="h-3 w-3 mr-1" /> Pause
                                    </Button>
                                )}
                                <Button
                                    size="sm"
                                    variant="destructive"
                                    className="h-7 text-[10px]"
                                    onClick={() => sendCommand(id, { command: 'stop' })}
                                >
                                    <Square className="h-3 w-3 mr-1" /> Stop
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </BaseFileNode>
    );
});

export default EventStreamNode;
