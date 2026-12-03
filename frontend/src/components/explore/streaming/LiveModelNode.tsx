import { memo, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { format } from 'date-fns';
import { Loader2, Maximize2, Radio, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Slider } from '~/components/ui/slider';
import BaseMinerNode from '~/components/explore/miner/BaseMinerNode';
import ModelView from '~/components/explore/streaming/ModelView';
import { useStreamingCatalog } from '~/hooks/explore/useStreamingCatalog';
import { useExploreFlowStore } from '~/stores/exploreStore';
import { modelOf, type RunSnapshot, useStreamingStore } from '~/stores/streamingStore';
import { saveOcpt } from '~/services/api';
import { handleMinerOutput } from '~/lib/explore/flowActions';
import { algorithmOf, type OnlineMinerNodeConfig, upstreamOfType } from '~/lib/explore/streaming';
import { MinerNode } from '~/types/explore/nodes';
import { type ModelKind, modelKindLabels } from '~/types/streaming.types';

interface LiveModelConfig {
    modelKind?: ModelKind;
}

const formatTime = (time: string | null) => {
    if (!time) return '';
    try {
        return format(new Date(time), 'yyyy-MM-dd HH:mm');
    } catch {
        return '';
    }
};

interface TimelineProps {
    history: RunSnapshot[];
    /** The selected index, or null to follow the latest emission. */
    index: number | null;
    onChange: (index: number | null) => void;
}

/** Scrubs through the recorded emissions of a run. */
const Timeline = ({ history, index, onChange }: TimelineProps) => {
    const shown = index ?? history.length - 1;
    const snapshot = history[shown];
    return (
        <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px]">
                <span className="font-mono text-slate-600">
                    item {snapshot?.position ?? 0}
                    {snapshot?.time && <span className="text-slate-400"> · {formatTime(snapshot.time)}</span>}
                </span>
                <button
                    className={`flex items-center gap-1 font-semibold ${index === null ? 'text-red-500' : 'text-slate-400 hover:text-slate-600'}`}
                    onClick={() => onChange(null)}
                >
                    <Radio className="h-3 w-3" /> Live
                </button>
            </div>
            {history.length > 1 && (
                <Slider
                    className="nodrag py-1 cursor-pointer"
                    min={0}
                    max={history.length - 1}
                    step={1}
                    value={[shown]}
                    onValueChange={(value) => onChange(value[0] === history.length - 1 ? null : value[0])}
                />
            )}
        </div>
    );
};

/**
 * Shows one kind of model emitted by the upstream Online Miner, live or at any recorded
 * emission of the replay.
 */
const LiveModelNode = memo<NodeProps<MinerNode>>((props) => {
    const { id, data } = props;
    const { modelKind } = data as unknown as LiveModelConfig;
    const updateNodeData = useExploreFlowStore((s) => s.updateNodeData);
    const miner = useExploreFlowStore((s) => upstreamOfType(id, 'onlineMinerNode', s.nodes, s.edges));
    const run = useStreamingStore((s) => (miner ? s.runs[miner.id] : undefined));
    const { data: catalog } = useStreamingCatalog();
    const [index, setIndex] = useState<number | null>(null);
    const [isMaximized, setIsMaximized] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    const algorithm = algorithmOf(catalog, (miner?.data as OnlineMinerNodeConfig | undefined)?.streamConfig?.algorithm);
    const kinds: ModelKind[] = run?.info.model_kinds ?? algorithm?.models ?? [];
    const kind = modelKind && kinds.includes(modelKind) ? modelKind : kinds[kinds.length - 1];

    const history = run?.history ?? [];
    const snapshot = index !== null && index < history.length ? history[index] : run?.latest;
    const model = kind ? modelOf(snapshot?.models, kind) : undefined;

    const save = async () => {
        if (!model) return;
        setIsSaving(true);
        try {
            const { file_id } = await saveOcpt(model);
            handleMinerOutput({
                nodeId: id,
                outputAssetId: file_id,
                outputAssetType: 'ocptAsset',
                outputNodeType: 'ocptFileNode',
                inputFileName: `Online_OCPT_${snapshot?.position ?? 0}`,
            });
            toast.success('OCPT saved');
        } catch (e) {
            console.error(e);
            toast.error('Failed to save the OCPT');
        } finally {
            setIsSaving(false);
        }
    };

    const renderContent = () => {
        if (!miner) {
            return <p className="text-[10px] text-slate-400 italic">Connect an Online Miner</p>;
        }
        return (
            <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1">
                    <Select
                        value={kind}
                        onValueChange={(value) => updateNodeData(id, { modelKind: value as ModelKind })}
                    >
                        <SelectTrigger className="nodrag h-7 text-xs flex-1">
                            <SelectValue placeholder="Model" />
                        </SelectTrigger>
                        <SelectContent>
                            {kinds.map((k) => (
                                <SelectItem key={k} value={k} className="text-xs">
                                    {modelKindLabels[k]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {model != null && (
                        <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-gray-400 hover:text-blue-600"
                            onClick={() => setIsMaximized(true)}
                        >
                            <Maximize2 className="h-3 w-3" />
                        </Button>
                    )}
                </div>
                {history.length > 0 && <Timeline history={history} index={index} onChange={setIndex} />}
                {kind && model != null ? (
                    <ModelView kind={kind} data={model} width={250} height={200} minimized />
                ) : (
                    <p className="text-[10px] text-slate-400 italic py-4 text-center">
                        Start the Event Stream to see the model evolve
                    </p>
                )}
                {kind === 'ocpt' && model != null && (
                    <Button
                        variant="outline"
                        size="sm"
                        className="w-full h-7 text-[10px] gap-1.5"
                        onClick={save}
                        disabled={isSaving}
                    >
                        {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                        Save this OCPT
                    </Button>
                )}
            </div>
        );
    };

    return (
        <BaseMinerNode
            {...props}
            title={kind ? `Live ${modelKindLabels[kind]}` : 'Live Model'}
            iconName="monitorPlay"
            handleOptions={[
                { id: 'target', position: Position.Left, type: 'target' as const },
                { id: 'source', position: Position.Right, type: 'source' as const },
            ]}
            dropdownOptions={[]}
            customContent={
                <div className="mt-2 border-t pt-2 w-[260px]">
                    {renderContent()}
                    <Dialog open={isMaximized} onOpenChange={setIsMaximized}>
                        <DialogContent className="max-w-[95vw] w-[1200px] h-[85vh] flex flex-col p-0 gap-0 overflow-hidden">
                            <DialogHeader className="p-4 border-b bg-white">
                                <DialogTitle>
                                    {kind ? modelKindLabels[kind] : 'Model'} of {algorithm?.label ?? 'the online miner'}
                                </DialogTitle>
                            </DialogHeader>
                            <div className="px-4 py-2 border-b">
                                {history.length > 0 && <Timeline history={history} index={index} onChange={setIndex} />}
                            </div>
                            <div className="flex-1 min-h-0 relative bg-slate-50/50">
                                {kind && model != null && (
                                    <ModelView kind={kind} data={model} width={1150} height={600} />
                                )}
                            </div>
                        </DialogContent>
                    </Dialog>
                </div>
            }
        />
    );
});

export default LiveModelNode;
