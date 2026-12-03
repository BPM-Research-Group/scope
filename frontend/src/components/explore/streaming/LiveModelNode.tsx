import { memo, useMemo, useState } from 'react';
import { ParentSize } from '@visx/responsive';
import type { NodeProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { format } from 'date-fns';
import { CheckCircle2, ChevronLeft, ChevronRight, Loader2, Maximize2, Radio, Save, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Slider } from '~/components/ui/slider';
import { Switch } from '~/components/ui/switch';
import BaseMinerNode from '~/components/explore/miner/BaseMinerNode';
import ModelView, { DEFAULT_PATH_SHARE } from '~/components/explore/streaming/ModelView';
import { useObjectTypeColors } from '~/hooks/explore/useObjectTypeColors';
import { useStreamingCatalog } from '~/hooks/explore/useStreamingCatalog';
import { useExploreFlowStore } from '~/stores/exploreStore';
import { modelOf, type RunSnapshot, useStreamingStore } from '~/stores/streamingStore';
import { saveOcpt } from '~/services/api';
import { handleMinerOutput } from '~/lib/explore/flowActions';
import { differingArcs, skeletonOf } from '~/lib/explore/ocdfgLayout';
import { algorithmOf, type OnlineMinerNodeConfig, upstreamOfType } from '~/lib/explore/streaming';
import { changeIndices, diffOcdfg, structureKey } from '~/lib/explore/streamingModels';
import { MinerNode } from '~/types/explore/nodes';
import { type ModelKind, modelKindLabels, type OcDfgModel } from '~/types/streaming.types';

interface LiveModelConfig {
    modelKind?: ModelKind;
    /** Compare with the model of the unbounded reference run. */
    showReference?: boolean;
    /** Share of OC-DFG arcs drawn. */
    pathShare?: number;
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
    /** History indices where the model's structure changed. */
    changes: number[];
    /** The selected index, or null to follow the latest emission. */
    index: number | null;
    onChange: (index: number | null) => void;
}

/**
 * Scrubs through the recorded emissions of a run. Ticks mark the emissions where the model's
 * structure changed; the arrows jump between them.
 */
const Timeline = ({ history, changes, index, onChange }: TimelineProps) => {
    const shown = index ?? history.length - 1;
    const snapshot = history[shown];
    const last = history.length - 1;
    const select = (i: number) => onChange(i >= last ? null : Math.max(0, i));
    const previous = [...changes].reverse().find((c) => c < shown);
    const next = changes.find((c) => c > shown);
    return (
        <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between text-[10px]">
                <span className="font-mono text-slate-600">
                    item {snapshot?.position ?? 0}
                    {snapshot?.time && <span className="text-slate-400"> · {formatTime(snapshot.time)}</span>}
                </span>
                <span className="flex items-center gap-1">
                    <button
                        className="nodrag text-slate-400 hover:text-slate-700 disabled:opacity-30"
                        disabled={previous === undefined}
                        onClick={() => previous !== undefined && select(previous)}
                        title="Previous change"
                    >
                        <ChevronLeft className="h-3 w-3" />
                    </button>
                    <span className="text-[9px] text-slate-400" title="Emissions that changed the structure">
                        {changes.length} changes
                    </span>
                    <button
                        className="nodrag text-slate-400 hover:text-slate-700 disabled:opacity-30"
                        disabled={next === undefined}
                        onClick={() => next !== undefined && select(next)}
                        title="Next change"
                    >
                        <ChevronRight className="h-3 w-3" />
                    </button>
                    <button
                        className={`nodrag ml-1 flex items-center gap-1 font-semibold ${index === null ? 'text-red-500' : 'text-slate-400 hover:text-slate-600'}`}
                        onClick={() => onChange(null)}
                    >
                        <Radio className="h-3 w-3" /> Live
                    </button>
                </span>
            </div>
            {history.length > 1 && (
                <div className="relative">
                    <div className="absolute inset-x-0 top-0 h-1.5 pointer-events-none">
                        {changes.map((c) => (
                            <span
                                key={c}
                                className="absolute top-0 w-px h-1.5 bg-blue-400"
                                style={{ left: `${(c / last) * 100}%` }}
                            />
                        ))}
                    </div>
                    <Slider
                        className="nodrag pt-2 pb-1 cursor-pointer"
                        min={0}
                        max={last}
                        step={1}
                        value={[shown]}
                        onValueChange={(value) => select(value[0])}
                    />
                </div>
            )}
        </div>
    );
};

interface ReferenceComparisonProps {
    agrees: boolean | null;
    /** OC-DFG arcs of the reference that the model lacks. */
    missing?: string[];
    /** OC-DFG arcs of the model that the reference lacks. */
    extra?: string[];
    showReference: boolean;
    onShowReference: (checked: boolean) => void;
    /** Label of the comparison switch. */
    toggleLabel: string;
}

const ArcList = ({ title, arcs, className }: { title: string; arcs: string[]; className: string }) =>
    arcs.length === 0 ? null : (
        <div>
            <p className={`text-[9px] font-semibold uppercase ${className}`}>
                {title} ({arcs.length})
            </p>
            {arcs.slice(0, 6).map((arc) => (
                <p key={arc} className="text-[9px] font-mono text-slate-500 truncate" title={arc}>
                    {arc}
                </p>
            ))}
            {arcs.length > 6 && <p className="text-[9px] text-slate-400">…</p>}
        </div>
    );

/** Agreement of a model with the model of the unbounded reference run. */
const ReferenceComparison = ({
    agrees,
    missing = [],
    extra = [],
    showReference,
    onShowReference,
    toggleLabel,
}: ReferenceComparisonProps) => (
    <div className="flex flex-col gap-1 bg-slate-50 rounded border border-slate-100 p-1.5">
        <div className="flex items-center justify-between">
            <span
                className={`flex items-center gap-1 text-[10px] font-semibold ${agrees ? 'text-green-600' : 'text-amber-600'}`}
            >
                {agrees ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                {agrees ? 'Equal to the unbounded run' : 'Differs from the unbounded run'}
            </span>
            <span className="flex items-center gap-1 text-[9px] text-slate-500">
                {toggleLabel}
                <Switch className="scale-75" checked={showReference} onCheckedChange={onShowReference} />
            </span>
        </div>
        <ArcList title="Missing arcs" arcs={missing} className="text-red-500" />
        <ArcList title="Extra arcs" arcs={extra} className="text-amber-600" />
    </div>
);

/**
 * Shows one kind of model emitted by the upstream Online Miner, live or at any recorded
 * emission of the replay.
 */
const LiveModelNode = memo<NodeProps<MinerNode>>((props) => {
    const { id, data } = props;
    const { modelKind, showReference = false, pathShare = DEFAULT_PATH_SHARE } = data as unknown as LiveModelConfig;
    const updateNodeData = useExploreFlowStore((s) => s.updateNodeData);
    const setPathShare = (share: number) => updateNodeData(id, { pathShare: share });
    const miner = useExploreFlowStore((s) => upstreamOfType(id, 'onlineMinerNode', s.nodes, s.edges));
    const run = useStreamingStore((s) => (miner ? s.runs[miner.id] : undefined));
    const { data: catalog } = useStreamingCatalog();
    const [index, setIndex] = useState<number | null>(null);
    const [isMaximized, setIsMaximized] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    const algorithm = algorithmOf(catalog, (miner?.data as OnlineMinerNodeConfig | undefined)?.streamConfig?.algorithm);
    const kinds: ModelKind[] = run?.info.model_kinds ?? algorithm?.models ?? [];
    const kind = modelKind && kinds.includes(modelKind) ? modelKind : kinds[kinds.length - 1];

    const history = useMemo(() => run?.history ?? [], [run?.history]);
    const snapshot = index !== null && index < history.length ? history[index] : run?.latest;
    const colorOf = useObjectTypeColors(id);
    const skeleton = useMemo(
        () =>
            kind === 'ocdfg'
                ? {
                      ...skeletonOf(
                          history.flatMap((h) => [
                              modelOf(h.models, 'ocdfg') as OcDfgModel,
                              modelOf(h.referenceModels, 'ocdfg') as OcDfgModel,
                          ])
                      ),
                      differing: differingArcs(
                          history.map((h) => [
                              modelOf(h.models, 'ocdfg') as OcDfgModel,
                              modelOf(h.referenceModels, 'ocdfg') as OcDfgModel,
                          ])
                      ),
                  }
                : undefined,
        [kind, history]
    );
    const changes = useMemo(
        () => (kind ? changeIndices(history.map((h) => structureKey(kind, modelOf(h.models, kind)))) : []),
        [kind, history]
    );
    const model = kind ? modelOf(snapshot?.models, kind) : undefined;
    const reference = kind ? modelOf(snapshot?.referenceModels, kind) : undefined;
    const diff = kind === 'ocdfg' && reference != null ? diffOcdfg(model as OcDfgModel, reference as OcDfgModel) : null;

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
                {history.length > 0 && (
                    <Timeline history={history} changes={changes} index={index} onChange={setIndex} />
                )}
                {kind && model != null ? (
                    <ModelView
                        kind={kind}
                        data={model}
                        skeleton={skeleton}
                        reference={reference}
                        showDiff={showReference}
                        colorOf={colorOf}
                        pathShare={pathShare}
                        onPathShare={setPathShare}
                        width={330}
                        height={kind === 'ocpt' ? 330 : 280}
                        compact
                    />
                ) : (
                    <p className="text-[10px] text-slate-400 italic py-4 text-center">
                        Start the Event Stream to see the model evolve
                    </p>
                )}
                {reference != null && (
                    <ReferenceComparison
                        agrees={snapshot?.agrees ?? null}
                        missing={diff?.missing}
                        extra={diff?.extra}
                        showReference={showReference}
                        onShowReference={(checked) => updateNodeData(id, { showReference: checked })}
                        toggleLabel={kind === 'ocdfg' ? 'Show difference' : 'Side by side'}
                    />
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
                <div className="mt-2 border-t pt-2 w-[340px]">
                    {renderContent()}
                    <Dialog open={isMaximized} onOpenChange={setIsMaximized}>
                        <DialogContent className="max-w-[95vw] w-[1200px] h-[85vh] flex flex-col p-0 gap-0 overflow-hidden">
                            <DialogHeader className="p-4 border-b bg-white">
                                <DialogTitle>
                                    {kind ? modelKindLabels[kind] : 'Model'} · {algorithm?.label ?? 'Online Miner'}
                                </DialogTitle>
                            </DialogHeader>
                            <div className="px-4 py-2 border-b">
                                {history.length > 0 && (
                                    <Timeline history={history} changes={changes} index={index} onChange={setIndex} />
                                )}
                            </div>
                            <div className="flex-1 min-h-0 relative bg-slate-50/50">
                                {kind && model != null && (
                                    <ParentSize>
                                        {({ width, height }) =>
                                            kind === 'ocpt' && showReference && reference != null ? (
                                                <div className="grid grid-cols-2 h-full divide-x">
                                                    {[
                                                        ['Bounded run', model],
                                                        ['Unbounded reference', reference],
                                                    ].map(([label, data]) => (
                                                        <div key={label as string} className="flex flex-col">
                                                            <p className="text-xs font-semibold text-slate-600 px-3 pt-2">
                                                                {label as string}
                                                            </p>
                                                            <ModelView
                                                                kind={kind}
                                                                data={data}
                                                                colorOf={colorOf}
                                                                width={width / 2}
                                                                height={height - 28}
                                                            />
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <ModelView
                                                    kind={kind}
                                                    data={model}
                                                    skeleton={skeleton}
                                                    reference={reference}
                                                    showDiff={showReference}
                                                    colorOf={colorOf}
                                                    pathShare={pathShare}
                                                    onPathShare={setPathShare}
                                                    width={width}
                                                    height={height}
                                                />
                                            )
                                        }
                                    </ParentSize>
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
