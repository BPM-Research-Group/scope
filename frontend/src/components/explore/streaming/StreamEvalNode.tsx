import { memo, type ReactNode, useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NodeProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import {
    ArrowLeft,
    Copy,
    Download,
    GitCompare,
    Loader2,
    Maximize2,
    Play,
    RotateCw,
    Ruler,
    TrendingUp,
} from 'lucide-react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import BaseMinerNode from '~/components/explore/miner/BaseMinerNode';
import CompareResults, { type ComparedRun } from '~/components/explore/streaming/eval/CompareResults';
import OverTimeResults from '~/components/explore/streaming/eval/OverTimeResults';
import SweepResults, { type SweepRow } from '~/components/explore/streaming/eval/SweepResults';
import { useObjectTypeColors } from '~/hooks/explore/useObjectTypeColors';
import { useStreamingCatalog } from '~/hooks/explore/useStreamingCatalog';
import { useExploreFlowStore } from '~/stores/exploreStore';
import { getStreamInfo, runStreamEval } from '~/services/api';
import {
    algorithmOf,
    describeRun,
    minersInto,
    type OnlineMinerNodeConfig,
    upstreamStreamFileId,
} from '~/lib/explore/streaming';
import { downloadJson, parseCapacities, summarizeReport } from '~/lib/explore/streamingEval';
import { MinerNode } from '~/types/explore/nodes';
import type { AlgorithmInfo, EvalReport, RunConfig, StreamingCatalog } from '~/types/streaming.types';

type Mode = 'time' | 'sweep' | 'compare';

interface StreamEvalConfig {
    mode?: Mode;
    /** About this many checkpoints over the log. */
    checkpoints?: number;
    /** The evaluated miner when several are connected (over time, sweep). */
    minerId?: string;
    sweepBuffer?: string;
    sweepCapacities?: string;
    sweepHeuristics?: string[];
    /** Mean recall a capacity must reach in a sweep. */
    target?: number;
}

type Results =
    | { mode: 'time'; label: string; config: RunConfig; report: EvalReport }
    | {
          mode: 'sweep';
          label: string;
          config: RunConfig;
          buffer: string;
          heuristics: string[];
          target: number;
          rows: SweepRow[];
      }
    | { mode: 'compare'; runs: (ComparedRun & { config: RunConfig })[] };

const MODES: { mode: Mode; title: string; description: string; icon: ReactNode }[] = [
    {
        mode: 'time',
        title: 'Over time',
        description: 'One miner against its unbounded run: quality per checkpoint and object type, lost arcs, cost.',
        icon: <TrendingUp className="h-3.5 w-3.5" />,
    },
    {
        mode: 'sweep',
        title: 'Capacity sweep',
        description: 'How much memory is enough: one buffer over capacities and heuristics.',
        icon: <Ruler className="h-3.5 w-3.5" />,
    },
    {
        mode: 'compare',
        title: 'Compare miners',
        description: 'All miners connected to this node on the same log, side by side.',
        icon: <GitCompare className="h-3.5 w-3.5" />,
    },
];

/** The configuration of a run as evaluated: premature evictions are always tracked. */
const evalConfig = (config: RunConfig): RunConfig => ({ ...config, track_premature: true });

const sweptConfig = (
    config: RunConfig,
    buffer: string,
    capacity: number,
    heuristic: string,
    catalog?: StreamingCatalog
): RunConfig => {
    const current = config.buffers?.[buffer];
    const info = catalog?.heuristics.find((h) => h.name === heuristic);
    return {
        ...config,
        unbounded: false,
        buffers: {
            ...config.buffers,
            [buffer]: {
                capacity,
                heuristic:
                    current?.heuristic.name === heuristic
                        ? current.heuristic
                        : { name: heuristic, params: info?.default_params ?? undefined },
            },
        },
    };
};

const RESULT_WIDTH = 760;

/**
 * Evaluates Online Miners on the Event Stream's log as fast as possible against their unbounded
 * reference runs. The kind of evaluation is chosen first; its results then get a wide view (and a
 * full-screen one).
 */
const StreamEvalNode = memo<NodeProps<MinerNode>>((props) => {
    const { id, data } = props;
    const config = data as unknown as StreamEvalConfig;
    const updateNodeData = useExploreFlowStore((s) => s.updateNodeData);
    const set = (patch: Partial<StreamEvalConfig>) => updateNodeData(id, patch);
    const miners = useExploreFlowStore(useShallow((s) => minersInto(id, s.nodes, s.edges)));
    const fileId = useExploreFlowStore((s) => upstreamStreamFileId(id, s.nodes, s.edges));
    const colorOf = useObjectTypeColors(id);
    const { data: catalog } = useStreamingCatalog();
    const { data: info } = useQuery({
        queryKey: ['streamInfo', fileId],
        queryFn: () => getStreamInfo(fileId!),
        enabled: !!fileId,
    });

    const [results, setResults] = useState<Results | null>(null);
    const [showResults, setShowResults] = useState(false);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [isMaximized, setIsMaximized] = useState(false);
    const [dialogWidth, setDialogWidth] = useState<number | null>(null);
    const measureDialog = useCallback((el: HTMLDivElement | null) => {
        if (el) setDialogWidth(el.clientWidth);
    }, []);

    const mode = config.mode ?? 'time';
    const miner = miners.find((m) => m.id === config.minerId) ?? miners[0];
    const runConfigOf = (node = miner) => (node?.data as OnlineMinerNodeConfig | undefined)?.streamConfig;
    const runConfig = runConfigOf();
    const algorithm = algorithmOf(catalog, runConfig?.algorithm);
    const describe = (node: typeof miner) => {
        const c = runConfigOf(node);
        return describeRun(c, algorithmOf(catalog, c?.algorithm));
    };
    const checkpoints = config.checkpoints ?? 50;
    const every = Math.max(1, Math.round((info?.event_count ?? 1000) / Math.max(1, checkpoints)));
    const options = { every, reference: true, models: true };
    const sweepBuffer = config.sweepBuffer ?? algorithm?.buffers[0]?.name;
    const sweepCapacities = config.sweepCapacities ?? '50, 100, 250, 500, 1000';
    const sweepHeuristics = config.sweepHeuristics ?? [
        runConfig?.buffers?.[sweepBuffer ?? '']?.heuristic.name ?? 'fifo',
    ];
    const target = config.target ?? 0.99;
    const isRunning = progress !== null;

    const unavailable = (m: Mode): string | null => {
        if (m === 'sweep' && algorithm?.kind !== 'buffered') return 'needs a miner with buffers';
        if (m === 'compare' && miners.length < 2) return 'connect two or more Online Miners';
        return null;
    };

    const fail = (e: any) => toast.error(e?.response?.data ?? 'Evaluation failed');

    const run = async () => {
        if (!fileId || !runConfig || unavailable(mode)) return;
        setShowResults(true);
        try {
            if (mode === 'time') {
                setProgress({ done: 0, total: 1 });
                setResults(null);
                const report = await runStreamEval(fileId, evalConfig(runConfig), options);
                setResults({ mode, label: describe(miner), config: runConfig, report });
            } else if (mode === 'sweep' && sweepBuffer) {
                const capacities = parseCapacities(sweepCapacities);
                const runs = sweepHeuristics.flatMap((heuristic) =>
                    capacities.map((capacity) => ({ heuristic, capacity }))
                );
                const rows: SweepRow[] = [];
                const base = {
                    mode,
                    label: describe(miner),
                    config: runConfig,
                    buffer: sweepBuffer,
                    heuristics: sweepHeuristics,
                    target,
                } as const;
                setResults({ ...base, rows: [] });
                for (const [i, { heuristic, capacity }] of runs.entries()) {
                    setProgress({ done: i, total: runs.length });
                    const swept = sweptConfig(runConfig, sweepBuffer, capacity, heuristic, catalog);
                    const report = await runStreamEval(fileId, evalConfig(swept), options);
                    rows.push({ heuristic, capacity, summary: summarizeReport(report), report });
                    setResults({ ...base, rows: [...rows] });
                }
            } else if (mode === 'compare') {
                const compared: (ComparedRun & { config: RunConfig })[] = [];
                setResults({ mode, runs: [] });
                for (const [i, node] of miners.entries()) {
                    setProgress({ done: i, total: miners.length });
                    const c = runConfigOf(node);
                    if (!c) continue;
                    const report = await runStreamEval(fileId, evalConfig(c), options);
                    compared.push({ label: describe(node), config: c, report });
                    setResults({ mode, runs: [...compared] });
                }
            }
        } catch (e) {
            fail(e);
        } finally {
            setProgress(null);
        }
    };

    const download = () => {
        if (!results) return;
        if (results.mode === 'time') downloadJson('stream-eval-over-time.json', results);
        if (results.mode === 'sweep')
            downloadJson('stream-eval-sweep.json', {
                ...results,
                rows: results.rows.map(({ heuristic, capacity, report }) => ({ heuristic, capacity, report })),
            });
        if (results.mode === 'compare') downloadJson('stream-eval-compare.json', results);
    };

    const copyConfig = async () => {
        if (!runConfig) return;
        await navigator.clipboard.writeText(JSON.stringify(evalConfig(runConfig), null, 2));
        toast.success('Run configuration copied (for `stream eval` in the backend)');
    };

    const renderResults = (width: number) => {
        if (!results) return null;
        if (results.mode === 'time') return <OverTimeResults report={results.report} width={width} colorOf={colorOf} />;
        if (results.mode === 'sweep') {
            if (results.rows.length === 0) return null;
            return (
                <SweepResults
                    rows={results.rows}
                    heuristics={results.heuristics}
                    buffer={results.buffer}
                    target={results.target}
                    width={width}
                />
            );
        }
        return results.runs.length === 0 ? null : <CompareResults runs={results.runs} width={width} />;
    };

    const subtitle = (r: Results) =>
        r.mode === 'compare'
            ? `${r.runs.length} miners`
            : r.mode === 'sweep'
              ? `${r.label} · ${r.buffer} over ${parseCapacities(sweepCapacities).join(', ')}`
              : r.label;

    const progressBar = progress && (
        <div className="flex items-center gap-2 text-[10px] text-slate-500">
            <Loader2 className="h-3 w-3 animate-spin" />
            {progress.total > 1 ? `Run ${progress.done + 1} of ${progress.total}` : 'Evaluating…'}
            <div className="flex-1 h-1 bg-slate-100 rounded overflow-hidden">
                <div
                    className="h-full bg-blue-500 transition-all"
                    style={{ width: `${(progress.total > 1 ? progress.done / progress.total : 0.5) * 100}%` }}
                />
            </div>
        </div>
    );

    const renderSetup = () => (
        <div className="flex flex-col gap-2 w-[300px]">
            <div className="flex flex-col gap-1">
                {MODES.map((m) => {
                    const reason = unavailable(m.mode);
                    const selected = mode === m.mode;
                    return (
                        <button
                            key={m.mode}
                            className={`nodrag text-left rounded border px-2 py-1.5 transition-colors ${selected ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:border-slate-300'} ${reason ? 'opacity-50' : ''}`}
                            onClick={() => set({ mode: m.mode })}
                        >
                            <span
                                className={`flex items-center gap-1.5 text-[11px] font-semibold ${selected ? 'text-blue-700' : 'text-slate-700'}`}
                            >
                                {m.icon}
                                {m.title}
                            </span>
                            <span className="block text-[9px] text-slate-500 leading-snug">
                                {reason ? `Not available: ${reason}.` : m.description}
                            </span>
                        </button>
                    );
                })}
            </div>

            <div className="flex flex-col gap-1.5 bg-slate-50 p-2 rounded border border-slate-100">
                {mode !== 'compare' && miners.length > 1 && (
                    <div className="flex flex-col gap-0.5">
                        <Label className="text-[10px] text-slate-600">Miner</Label>
                        <Select value={miner?.id} onValueChange={(minerId) => set({ minerId })}>
                            <SelectTrigger className="nodrag h-6 text-[10px]">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {miners.map((m) => (
                                    <SelectItem key={m.id} value={m.id} className="text-xs">
                                        {describe(m)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                )}
                {mode !== 'compare' && miners.length === 1 && (
                    <p className="text-[10px] text-slate-600 truncate" title={describe(miner)}>
                        {describe(miner)}
                    </p>
                )}
                {mode === 'compare' && (
                    <ul className="text-[10px] text-slate-600">
                        {miners.map((m) => (
                            <li key={m.id} className="truncate">
                                · {describe(m)}
                            </li>
                        ))}
                    </ul>
                )}
                {mode === 'sweep' && algorithm?.kind === 'buffered' && (
                    <SweepSettings
                        algorithm={algorithm}
                        catalog={catalog}
                        buffer={sweepBuffer}
                        capacities={sweepCapacities}
                        heuristics={sweepHeuristics}
                        target={target}
                        onChange={set}
                    />
                )}
                <div className="flex items-center justify-between">
                    <Label
                        className="text-[10px] text-slate-600"
                        title="Models are compared with the reference at each checkpoint"
                    >
                        Checkpoints
                    </Label>
                    <span className="flex items-center gap-1 text-[9px] text-slate-400">
                        every {every.toLocaleString()} items ·
                        <Input
                            type="number"
                            min={2}
                            className="nodrag h-6 w-14 text-[10px] px-1 py-0 text-right"
                            value={checkpoints}
                            onChange={(e) => set({ checkpoints: Math.max(2, Number(e.target.value)) })}
                        />
                    </span>
                </div>
            </div>

            <Button size="sm" className="h-7 text-[10px]" disabled={isRunning || !!unavailable(mode)} onClick={run}>
                <Play className="h-3 w-3 mr-1" />
                Run {MODES.find((m) => m.mode === mode)?.title.toLowerCase()}
            </Button>
            {results && !isRunning && (
                <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setShowResults(true)}>
                    Show last results
                </Button>
            )}
        </div>
    );

    const renderResultsView = () => (
        <div className="flex flex-col gap-2" style={{ width: RESULT_WIDTH }}>
            <div className="flex items-center gap-1">
                <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5 text-[10px]"
                    onClick={() => setShowResults(false)}
                >
                    <ArrowLeft className="h-3 w-3 mr-1" /> Setup
                </Button>
                <span className="text-[11px] font-semibold text-slate-700">
                    {MODES.find((m) => m.mode === (results?.mode ?? mode))?.title}
                </span>
                <span className="text-[10px] text-slate-500 truncate flex-1">
                    {results && `· ${subtitle(results)} · ${(info?.event_count ?? 0).toLocaleString()} events`}
                </span>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="Run again"
                    disabled={isRunning}
                    onClick={run}
                >
                    <RotateCw className="h-3 w-3" />
                </Button>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="Download reports"
                    disabled={!results}
                    onClick={download}
                >
                    <Download className="h-3 w-3" />
                </Button>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="Copy run configuration"
                    onClick={copyConfig}
                >
                    <Copy className="h-3 w-3" />
                </Button>
                <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="Full screen"
                    disabled={!results}
                    onClick={() => setIsMaximized(true)}
                >
                    <Maximize2 className="h-3 w-3" />
                </Button>
            </div>
            {progressBar}
            <div className="bg-slate-50 rounded p-2 nodrag cursor-default">
                {renderResults(RESULT_WIDTH - 16) ?? (
                    <p className="text-[10px] text-slate-400 italic py-6 text-center">
                        Results appear here as runs finish.
                    </p>
                )}
            </div>
        </div>
    );

    const renderContent = () => {
        if (miners.length === 0)
            return <p className="text-[10px] text-slate-400 italic w-[300px]">Connect an Online Miner</p>;
        if (!fileId) {
            return (
                <p className="text-[10px] text-slate-400 italic w-[300px]">
                    Connect the miner to an Event Stream with a log
                </p>
            );
        }
        return showResults ? renderResultsView() : renderSetup();
    };

    return (
        <BaseMinerNode
            {...props}
            title="Stream Evaluation"
            iconName="chartLine"
            handleOptions={[{ id: 'target', position: Position.Left, type: 'target' as const }]}
            dropdownOptions={[]}
            customContent={
                <div className="mt-2 border-t pt-2">
                    {renderContent()}
                    <Dialog open={isMaximized} onOpenChange={setIsMaximized}>
                        <DialogContent className="max-w-[95vw] w-[1240px] max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden">
                            <DialogHeader className="px-4 py-3 border-b bg-white">
                                <DialogTitle className="text-base">
                                    {MODES.find((m) => m.mode === results?.mode)?.title} ·{' '}
                                    <span className="font-normal text-slate-500">{results && subtitle(results)}</span>
                                </DialogTitle>
                            </DialogHeader>
                            <div className="overflow-y-auto overflow-x-hidden p-4 bg-slate-50" ref={measureDialog}>
                                {dialogWidth && renderResults(dialogWidth - 32)}
                            </div>
                        </DialogContent>
                    </Dialog>
                </div>
            }
        />
    );
});

interface SweepSettingsProps {
    algorithm: AlgorithmInfo;
    catalog?: StreamingCatalog;
    buffer?: string;
    capacities: string;
    heuristics: string[];
    target: number;
    onChange: (patch: Partial<StreamEvalConfig>) => void;
}

const SweepSettings = ({
    algorithm,
    catalog,
    buffer,
    capacities,
    heuristics,
    target,
    onChange,
}: SweepSettingsProps) => {
    const bufferInfo = algorithm.buffers.find((b) => b.name === buffer);
    return (
        <>
            <div className="flex items-center justify-between gap-2">
                <Label className="text-[10px] text-slate-600">Buffer</Label>
                <Select value={buffer} onValueChange={(name) => onChange({ sweepBuffer: name })}>
                    <SelectTrigger className="nodrag h-6 text-[10px] w-24">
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
            </div>
            <div className="flex flex-col gap-0.5">
                <Label className="text-[10px] text-slate-600">Capacities</Label>
                <Input
                    className="nodrag h-6 text-[10px] px-1"
                    value={capacities}
                    placeholder="e.g. 50, 100, 500"
                    onChange={(e) => onChange({ sweepCapacities: e.target.value })}
                />
            </div>
            <div className="flex flex-col gap-0.5">
                <Label className="text-[10px] text-slate-600">Heuristics</Label>
                <div className="flex flex-wrap gap-x-2 gap-y-1">
                    {catalog?.heuristics.map((h) => (
                        <label
                            key={h.name}
                            className="flex items-center gap-1 text-[10px] text-slate-600"
                            title={h.description}
                        >
                            <Checkbox
                                className="nodrag h-3 w-3"
                                disabled={h.needs_lifecycle && !bufferInfo?.lifecycle}
                                checked={heuristics.includes(h.name)}
                                onCheckedChange={(checked) =>
                                    onChange({
                                        sweepHeuristics: checked
                                            ? [...heuristics, h.name]
                                            : heuristics.filter((n) => n !== h.name),
                                    })
                                }
                            />
                            {h.name}
                        </label>
                    ))}
                </div>
            </div>
            <div className="flex items-center justify-between">
                <Label
                    className="text-[10px] text-slate-600"
                    title="A capacity suffices when its mean arc recall reaches this"
                >
                    Target recall
                </Label>
                <Input
                    type="number"
                    step={0.01}
                    min={0}
                    max={1}
                    className="nodrag h-6 w-16 text-[10px] px-1 py-0 text-right"
                    value={target}
                    onChange={(e) => onChange({ target: Math.min(1, Math.max(0, Number(e.target.value))) })}
                />
            </div>
        </>
    );
};

export default StreamEvalNode;
