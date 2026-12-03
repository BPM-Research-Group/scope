import { memo, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NodeProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { Copy, Download, Loader2, Play } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import BaseMinerNode from '~/components/explore/miner/BaseMinerNode';
import LineChart, { type Series } from '~/components/explore/streaming/LineChart';
import { useStreamingCatalog } from '~/hooks/explore/useStreamingCatalog';
import { useExploreFlowStore } from '~/stores/exploreStore';
import { getStreamInfo, runStreamEval } from '~/services/api';
import { algorithmOf, type OnlineMinerNodeConfig, upstreamOfType, upstreamStreamFileId } from '~/lib/explore/streaming';
import {
    checkpointMetrics,
    downloadJson,
    parseCapacities,
    type RunSummary,
    summarizeReport,
} from '~/lib/explore/streamingEval';
import { MinerNode } from '~/types/explore/nodes';
import type { EvalReport, RunConfig } from '~/types/streaming.types';

interface StreamEvalConfig {
    /** Checkpoint every this many items; 0 picks about 50 checkpoints. */
    evalEvery?: number;
    sweepBuffer?: string;
    sweepCapacities?: string;
    sweepHeuristics?: string[];
}

interface SweepRow {
    heuristic: string;
    capacity: number;
    summary: RunSummary;
    report: EvalReport;
}

const COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2'];

const percent = (value: number | null) => (value == null ? '–' : `${(value * 100).toFixed(1)}%`);

/** The configuration of a run as evaluated: premature evictions are always tracked. */
const evalConfig = (config: RunConfig): RunConfig => ({ ...config, track_premature: true });

/**
 * Evaluates the configuration of the upstream Online Miner on the Event Stream's log as fast as
 * possible against the unbounded reference run, once or as a sweep over a buffer's capacity.
 */
const StreamEvalNode = memo<NodeProps<MinerNode>>((props) => {
    const { id, data } = props;
    const config = data as unknown as StreamEvalConfig;
    const updateNodeData = useExploreFlowStore((s) => s.updateNodeData);
    const miner = useExploreFlowStore((s) => upstreamOfType(id, 'onlineMinerNode', s.nodes, s.edges));
    const fileId = useExploreFlowStore((s) => upstreamStreamFileId(id, s.nodes, s.edges));
    const { data: catalog } = useStreamingCatalog();
    const { data: info } = useQuery({
        queryKey: ['streamInfo', fileId],
        queryFn: () => getStreamInfo(fileId!),
        enabled: !!fileId,
    });

    const [report, setReport] = useState<EvalReport | null>(null);
    const [sweep, setSweep] = useState<SweepRow[]>([]);
    const [progress, setProgress] = useState<string | null>(null);

    const runConfig = (miner?.data as OnlineMinerNodeConfig | undefined)?.streamConfig;
    const algorithm = algorithmOf(catalog, runConfig?.algorithm);
    const every = config.evalEvery || Math.max(1, Math.round((info?.event_count ?? 1000) / 50));
    const sweepBuffer = config.sweepBuffer ?? algorithm?.buffers[0]?.name;
    const sweepCapacities = config.sweepCapacities ?? '50, 100, 250, 500, 1000';
    const sweepHeuristics = config.sweepHeuristics ?? [
        runConfig?.buffers?.[sweepBuffer ?? '']?.heuristic.name ?? 'fifo',
    ];
    const isRunning = progress !== null;
    const options = { every, reference: true, models: true };

    const evaluate = async () => {
        if (!fileId || !runConfig) return;
        setProgress('Evaluating…');
        try {
            setReport(await runStreamEval(fileId, evalConfig(runConfig), options));
        } catch (e: any) {
            toast.error(e?.response?.data ?? 'Evaluation failed');
        } finally {
            setProgress(null);
        }
    };

    const runSweep = async () => {
        if (!fileId || !runConfig || !sweepBuffer) return;
        const capacities = parseCapacities(sweepCapacities);
        const runs = sweepHeuristics.flatMap((heuristic) => capacities.map((capacity) => ({ heuristic, capacity })));
        const rows: SweepRow[] = [];
        setSweep([]);
        try {
            for (const [i, { heuristic, capacity }] of runs.entries()) {
                setProgress(`Run ${i + 1} / ${runs.length}`);
                const heuristicInfo = catalog?.heuristics.find((h) => h.name === heuristic);
                const current = runConfig.buffers?.[sweepBuffer];
                const swept: RunConfig = {
                    ...runConfig,
                    unbounded: false,
                    buffers: {
                        ...runConfig.buffers,
                        [sweepBuffer]: {
                            capacity,
                            heuristic:
                                current?.heuristic.name === heuristic
                                    ? current.heuristic
                                    : { name: heuristic, params: heuristicInfo?.default_params ?? undefined },
                        },
                    },
                };
                const result = await runStreamEval(fileId, evalConfig(swept), options);
                rows.push({ heuristic, capacity, summary: summarizeReport(result), report: result });
                setSweep([...rows]);
            }
        } catch (e: any) {
            toast.error(e?.response?.data ?? 'Sweep failed');
        } finally {
            setProgress(null);
        }
    };

    const metrics = useMemo(() => (report ? checkpointMetrics(report) : []), [report]);
    const summary = useMemo(() => (report ? summarizeReport(report) : null), [report]);
    const hasArcs = metrics.some((m) => m.arcRecall != null);

    const qualitySeries: Series[] = [
        ...(hasArcs
            ? [
                  {
                      label: 'Arc recall',
                      color: COLORS[0],
                      points: metrics.map((m) => ({ x: m.position, y: m.arcRecall })),
                  },
                  {
                      label: 'Arc precision',
                      color: COLORS[1],
                      points: metrics.map((m) => ({ x: m.position, y: m.arcPrecision })),
                  },
              ]
            : []),
        { label: 'Equal to reference', color: COLORS[2], points: metrics.map((m) => ({ x: m.position, y: m.agrees })) },
    ];
    const memorySeries: Series[] = [
        { label: 'Keys buffered', color: COLORS[0], points: metrics.map((m) => ({ x: m.position, y: m.memoryUsed })) },
        {
            label: 'Premature evictions',
            color: COLORS[3],
            points: metrics.map((m) => ({ x: m.position, y: m.premature })),
        },
    ];
    const sweepSeries: Series[] = sweepHeuristics.map((heuristic, i) => ({
        label: heuristic,
        color: COLORS[i % COLORS.length],
        points: sweep
            .filter((r) => r.heuristic === heuristic)
            .map((r) => ({
                x: r.capacity,
                y: hasArcs || r.summary.meanArcRecall != null ? r.summary.meanArcRecall : r.summary.agreementRate,
            })),
    }));

    const renderContent = () => {
        if (!miner || !runConfig) return <p className="text-[10px] text-slate-400 italic">Connect an Online Miner</p>;
        if (!fileId) {
            return <p className="text-[10px] text-slate-400 italic">Connect the miner to an Event Stream with a log</p>;
        }
        return (
            <div className="flex flex-col gap-2">
                <p className="text-[10px] text-slate-500">
                    {algorithm?.label ?? runConfig.algorithm} on {info?.event_count ?? '…'} events, against the
                    unbounded run.
                </p>
                <div className="flex items-center justify-between">
                    <Label className="text-[10px] text-slate-600">Checkpoint every</Label>
                    <Input
                        type="number"
                        min={1}
                        className="nodrag h-6 w-20 text-[10px] px-1 py-0 text-right"
                        value={every}
                        onChange={(e) => updateNodeData(id, { evalEvery: Math.max(1, Number(e.target.value)) })}
                    />
                </div>
                <Button size="sm" className="h-7 text-[10px]" disabled={isRunning} onClick={evaluate}>
                    {isRunning ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Play className="h-3 w-3 mr-1" />}
                    {progress ?? 'Evaluate'}
                </Button>

                {report && summary && (
                    <div className="flex flex-col gap-2 border-t pt-2">
                        <div className="grid grid-cols-2 gap-1 text-[10px]">
                            <span className="text-slate-500">Equal to reference</span>
                            <span className="text-right font-semibold">{percent(summary.agreementRate)}</span>
                            {hasArcs && (
                                <>
                                    <span className="text-slate-500">Mean arc recall</span>
                                    <span className="text-right font-semibold">{percent(summary.meanArcRecall)}</span>
                                    <span className="text-slate-500">Mean arc precision</span>
                                    <span className="text-right font-semibold">
                                        {percent(summary.meanArcPrecision)}
                                    </span>
                                </>
                            )}
                            <span className="text-slate-500">Memory bound</span>
                            <span className="text-right font-semibold">{summary.memoryBound ?? '∞'}</span>
                            <span className="text-slate-500">Premature evictions</span>
                            <span className="text-right font-semibold">{summary.premature}</span>
                            <span className="text-slate-500">Step time</span>
                            <span className="text-right font-semibold">{summary.stepMillis.toFixed(0)} ms</span>
                        </div>
                        <LineChart series={qualitySeries} width={250} height={130} xLabel="items" yDomain={[0, 1]} />
                        <LineChart series={memorySeries} width={250} height={130} xLabel="items" />
                    </div>
                )}

                {algorithm?.kind === 'buffered' && (
                    <div className="flex flex-col gap-1.5 border-t pt-2">
                        <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                            Capacity sweep
                        </p>
                        <Select value={sweepBuffer} onValueChange={(name) => updateNodeData(id, { sweepBuffer: name })}>
                            <SelectTrigger className="nodrag h-6 text-[10px]">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {algorithm.buffers.map((b) => (
                                    <SelectItem key={b.name} value={b.name} className="text-xs">
                                        {b.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Input
                            className="nodrag h-6 text-[10px] px-1"
                            value={sweepCapacities}
                            placeholder="Capacities, e.g. 50, 100, 500"
                            onChange={(e) => updateNodeData(id, { sweepCapacities: e.target.value })}
                        />
                        <div className="flex flex-wrap gap-x-2 gap-y-1">
                            {catalog?.heuristics.map((h) => {
                                const buffer = algorithm.buffers.find((b) => b.name === sweepBuffer);
                                const disabled = h.needs_lifecycle && !buffer?.lifecycle;
                                return (
                                    <label key={h.name} className="flex items-center gap-1 text-[10px] text-slate-600">
                                        <Checkbox
                                            className="nodrag h-3 w-3"
                                            disabled={disabled}
                                            checked={sweepHeuristics.includes(h.name)}
                                            onCheckedChange={(checked) =>
                                                updateNodeData(id, {
                                                    sweepHeuristics: checked
                                                        ? [...sweepHeuristics, h.name]
                                                        : sweepHeuristics.filter((n) => n !== h.name),
                                                })
                                            }
                                        />
                                        {h.name}
                                    </label>
                                );
                            })}
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[10px]"
                            disabled={isRunning || sweepHeuristics.length === 0}
                            onClick={runSweep}
                        >
                            Run sweep
                        </Button>
                        {sweep.length > 0 && (
                            <>
                                <LineChart
                                    series={sweepSeries}
                                    width={250}
                                    height={130}
                                    xLabel={`capacity of ${sweepBuffer}`}
                                    yDomain={[0, 1]}
                                />
                                <p className="text-[9px] text-slate-400">
                                    {sweep.some((r) => r.summary.meanArcRecall != null)
                                        ? 'Mean arc recall'
                                        : 'Share of checkpoints equal to the reference'}{' '}
                                    per capacity
                                </p>
                                <table className="text-[9px] w-full">
                                    <thead>
                                        <tr className="text-slate-400 text-left">
                                            <th>heuristic</th>
                                            <th className="text-right">cap.</th>
                                            <th className="text-right">equal</th>
                                            <th className="text-right">recall</th>
                                            <th className="text-right">prem.</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {sweep.map((r) => (
                                            <tr key={`${r.heuristic}-${r.capacity}`} className="text-slate-600">
                                                <td>{r.heuristic}</td>
                                                <td className="text-right">{r.capacity}</td>
                                                <td className="text-right">{percent(r.summary.agreementRate)}</td>
                                                <td className="text-right">{percent(r.summary.meanArcRecall)}</td>
                                                <td className="text-right">{r.summary.premature}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </>
                        )}
                    </div>
                )}

                <div className="grid grid-cols-2 gap-1 border-t pt-2">
                    <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 text-[10px]"
                        disabled={!report && sweep.length === 0}
                        onClick={() =>
                            downloadJson('stream-eval.json', {
                                report,
                                sweep: sweep.map(({ heuristic, capacity, report }) => ({
                                    heuristic,
                                    capacity,
                                    report,
                                })),
                            })
                        }
                    >
                        <Download className="h-3 w-3 mr-1" /> Reports
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 text-[10px]"
                        onClick={async () => {
                            await navigator.clipboard.writeText(JSON.stringify(evalConfig(runConfig), null, 2));
                            toast.success('Run configuration copied (for backend stream eval)');
                        }}
                    >
                        <Copy className="h-3 w-3 mr-1" /> Config
                    </Button>
                </div>
            </div>
        );
    };

    return (
        <BaseMinerNode
            {...props}
            title="Stream Evaluation"
            iconName="chartLine"
            handleOptions={[{ id: 'target', position: Position.Left, type: 'target' as const }]}
            dropdownOptions={[]}
            customContent={<div className="mt-2 border-t pt-2 w-[260px]">{renderContent()}</div>}
        />
    );
});

export default StreamEvalNode;
