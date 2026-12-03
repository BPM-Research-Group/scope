import { memo, useEffect, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { CheckCircle2, ChevronDown, ChevronRight, XCircle } from 'lucide-react';
import { Label } from '~/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Switch } from '~/components/ui/switch';
import BaseMinerNode from '~/components/explore/miner/BaseMinerNode';
import BufferMonitor from '~/components/explore/streaming/BufferMonitor';
import BufferSettings from '~/components/explore/streaming/BufferSettings';
import OcptSettings from '~/components/explore/streaming/OcptSettings';
import ParamsForm from '~/components/explore/streaming/ParamsForm';
import { useStreamingCatalog } from '~/hooks/explore/useStreamingCatalog';
import { useExploreFlowStore } from '~/stores/exploreStore';
import { useStreamingStore } from '~/stores/streamingStore';
import { algorithmOf, DEFAULT_ALGORITHM, defaultRunConfig, type OnlineMinerNodeConfig } from '~/lib/explore/streaming';
import { MinerNode } from '~/types/explore/nodes';
import { memoryValue, modelKindLabels, type RunConfig } from '~/types/streaming.types';

const SectionToggle = ({ open, onToggle, label }: { open: boolean; onToggle: () => void; label: string }) => (
    <div
        className="flex items-center gap-1 cursor-pointer select-none text-slate-500 hover:text-slate-700"
        onClick={onToggle}
    >
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        <span className="text-[10px] font-semibold uppercase tracking-wider">{label}</span>
    </div>
);

/**
 * An online algorithm of the streaming catalog. Its configuration (algorithm, parameters,
 * buffers) is sent as a run when the connected Event Stream starts; while replaying it shows the
 * run's memory, buffers and agreement with the unbounded reference run.
 */
const OnlineMinerNode = memo<NodeProps<MinerNode>>((props) => {
    const { id, data } = props;
    const { streamConfig, compareReference = false } = data as unknown as OnlineMinerNodeConfig;
    const updateNodeData = useExploreFlowStore((s) => s.updateNodeData);
    const { data: catalog, isError } = useStreamingCatalog();
    const run = useStreamingStore((s) => s.runs[id]);
    const session = useStreamingStore((s) => (run ? s.sessions[run.sessionId] : undefined));
    const [showConfig, setShowConfig] = useState(true);
    const [showBuffers, setShowBuffers] = useState(true);

    const algorithm = algorithmOf(catalog, streamConfig?.algorithm);
    const isReplaying =
        session?.status === 'running' || session?.status === 'paused' || session?.status === 'connecting';

    // A new node starts with the defaults of the default algorithm.
    useEffect(() => {
        if (!streamConfig && catalog) {
            const initial = algorithmOf(catalog, DEFAULT_ALGORITHM) ?? catalog.algorithms[0];
            if (initial) updateNodeData(id, { streamConfig: defaultRunConfig(initial) });
        }
    }, [streamConfig, catalog, id, updateNodeData]);

    useEffect(() => {
        if (isReplaying) setShowConfig(false);
    }, [isReplaying]);

    const setConfig = (patch: Partial<RunConfig>) =>
        updateNodeData(id, { streamConfig: { ...(streamConfig as RunConfig), ...patch } });

    const latest = run?.latest;
    const memory = latest ? memoryValue(latest.memory) : null;

    const renderConfig = () => {
        if (isError) return <p className="text-[10px] text-red-500">Streaming catalog unavailable</p>;
        if (!catalog || !streamConfig) return <div className="h-8 animate-pulse bg-gray-100 rounded" />;
        return (
            <div className="flex flex-col gap-2">
                <Select
                    value={streamConfig.algorithm}
                    disabled={isReplaying}
                    onValueChange={(key) => {
                        const next = algorithmOf(catalog, key);
                        if (next) updateNodeData(id, { streamConfig: defaultRunConfig(next) });
                    }}
                >
                    <SelectTrigger className="nodrag h-7 text-xs">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {catalog.algorithms.map((a) => (
                            <SelectItem key={a.key} value={a.key} className="text-xs">
                                {a.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                {algorithm && (
                    <p className="text-[10px] text-slate-500 leading-snug">
                        {algorithm.description}{' '}
                        <span className="text-slate-400">
                            Emits {algorithm.models.map((m) => modelKindLabels[m]).join(', ')}.
                        </span>
                    </p>
                )}
                <SectionToggle open={showConfig} onToggle={() => setShowConfig(!showConfig)} label="Configuration" />
                {showConfig && algorithm && (
                    <div className="flex flex-col gap-2 bg-slate-50 p-2 rounded border border-slate-100">
                        {algorithm.key === 'ocpt' ? (
                            <OcptSettings
                                value={streamConfig.params ?? algorithm.default_params}
                                disabled={isReplaying}
                                onChange={(params) => setConfig({ params })}
                            />
                        ) : (
                            <ParamsForm
                                value={streamConfig.params ?? algorithm.default_params}
                                disabled={isReplaying}
                                onChange={(params) => setConfig({ params })}
                            />
                        )}
                        {algorithm.kind === 'buffered' && (
                            <>
                                <div className="flex items-center justify-between">
                                    <Label className="text-[10px] text-slate-600">Unbounded buffers</Label>
                                    <Switch
                                        className="scale-75"
                                        checked={streamConfig.unbounded ?? false}
                                        disabled={isReplaying}
                                        onCheckedChange={(unbounded) => setConfig({ unbounded })}
                                    />
                                </div>
                                <div className="flex items-center justify-between">
                                    <Label className="text-[10px] text-slate-600">Track premature evictions</Label>
                                    <Switch
                                        className="scale-75"
                                        checked={streamConfig.track_premature ?? false}
                                        disabled={isReplaying}
                                        onCheckedChange={(track_premature) => setConfig({ track_premature })}
                                    />
                                </div>
                                <div className="flex items-center justify-between">
                                    <Label className="text-[10px] text-slate-600">Compare with unbounded run</Label>
                                    <Switch
                                        className="scale-75"
                                        checked={compareReference}
                                        disabled={isReplaying}
                                        onCheckedChange={(checked) => updateNodeData(id, { compareReference: checked })}
                                    />
                                </div>
                                {!streamConfig.unbounded && (
                                    <BufferSettings
                                        buffers={algorithm.buffers}
                                        heuristics={catalog.heuristics}
                                        config={streamConfig.buffers ?? {}}
                                        disabled={isReplaying}
                                        onChange={(buffers) => setConfig({ buffers })}
                                    />
                                )}
                            </>
                        )}
                    </div>
                )}
            </div>
        );
    };

    const renderLive = () => {
        if (!latest) {
            return (
                <p className="text-[10px] text-slate-400 italic">
                    {isReplaying ? 'Waiting for the first model…' : 'Start the connected Event Stream to run'}
                </p>
            );
        }
        return (
            <div className="flex flex-col gap-2">
                <div className="grid grid-cols-3 gap-1 text-center">
                    <div className="bg-slate-50 rounded p-1">
                        <p className="text-[9px] text-slate-400 uppercase">Items</p>
                        <p className="text-xs font-bold text-slate-700">{latest.position}</p>
                    </div>
                    <div className="bg-slate-50 rounded p-1">
                        <p className="text-[9px] text-slate-400 uppercase">Memory</p>
                        <p className="text-xs font-bold text-slate-700">{memory ?? '∞'}</p>
                    </div>
                    <div className="bg-slate-50 rounded p-1">
                        <p className="text-[9px] text-slate-400 uppercase">Step ms</p>
                        <p className="text-xs font-bold text-slate-700">{latest.stepMillis.toFixed(0)}</p>
                    </div>
                </div>
                {latest.agrees != null && (
                    <div
                        className={`flex items-center gap-1 text-[10px] font-semibold ${latest.agrees ? 'text-green-600' : 'text-amber-600'}`}
                    >
                        {latest.agrees ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                        {latest.agrees ? 'Equal to the unbounded run' : 'Differs from the unbounded run'}
                    </div>
                )}
                {latest.buffers.length > 0 && (
                    <>
                        <SectionToggle
                            open={showBuffers}
                            onToggle={() => setShowBuffers(!showBuffers)}
                            label="Buffers"
                        />
                        {showBuffers && <BufferMonitor buffers={latest.buffers} />}
                    </>
                )}
            </div>
        );
    };

    return (
        <BaseMinerNode
            {...props}
            title={algorithm?.label ?? 'Online Miner'}
            iconName="cpu"
            handleOptions={[
                { id: 'target', position: Position.Left, type: 'target' as const },
                { id: 'source', position: Position.Right, type: 'source' as const },
            ]}
            dropdownOptions={[]}
            customContent={
                <div className="mt-2 border-t pt-2 space-y-3 w-[260px]">
                    {renderConfig()}
                    <div className="border-t pt-2">{renderLive()}</div>
                </div>
            }
        />
    );
});

export default OnlineMinerNode;
