import { SERIES_COLORS } from '~/components/explore/streaming/eval/OverTimeResults';
import { compact, Panel, percent } from '~/components/explore/streaming/eval/Parts';
import LineChart, { type Series } from '~/components/explore/streaming/LineChart';
import { checkpointMetrics, summarizeReport, throughput } from '~/lib/explore/streamingEval';
import type { EvalReport } from '~/types/streaming.types';

export interface ComparedRun {
    label: string;
    report: EvalReport;
}

/** Several miners on the same log, each against its own unbounded reference. */
const CompareResults = ({ runs, width }: { runs: ComparedRun[]; width: number }) => {
    const metrics = runs.map((run) => checkpointMetrics(run.report));
    const half = (width - 8) / 2;
    const lowest = Math.min(1, ...metrics.flat().flatMap((m) => [m.arcRecall ?? 1, m.arcPrecision ?? 1]));
    const qualityDomain: [number, number] = [Math.max(0, Math.floor((lowest - 0.01) * 20) / 20), 1];
    const series = (value: (m: ReturnType<typeof checkpointMetrics>[number]) => number | null): Series[] =>
        runs.map((run, i) => ({
            label: run.label,
            color: SERIES_COLORS[i % SERIES_COLORS.length],
            points: metrics[i].map((m) => ({ x: m.position, y: value(m) })),
        }));
    return (
        <div className="flex flex-col gap-2">
            <Panel title="Summary">
                <table className="w-full text-[10px]">
                    <thead className="text-slate-400 text-left">
                        <tr>
                            <th className="font-normal">miner</th>
                            <th className="font-normal text-right">mean recall</th>
                            <th className="font-normal text-right">mean precision</th>
                            <th className="font-normal text-right">exact</th>
                            <th className="font-normal text-right">memory bound</th>
                            <th className="font-normal text-right">premature</th>
                            <th className="font-normal text-right">throughput</th>
                        </tr>
                    </thead>
                    <tbody>
                        {runs.map((run, i) => {
                            const summary = summarizeReport(run.report);
                            const rate = throughput(run.report);
                            return (
                                <tr key={run.label} className="text-slate-600">
                                    <td className="truncate max-w-[220px]" title={run.label}>
                                        <span
                                            className="inline-block w-2 h-0.5 mr-1 align-middle"
                                            style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }}
                                        />
                                        {run.label}
                                    </td>
                                    <td className="text-right tabular-nums">{percent(summary.meanArcRecall)}</td>
                                    <td className="text-right tabular-nums">{percent(summary.meanArcPrecision)}</td>
                                    <td className="text-right tabular-nums">{percent(summary.agreementRate)}</td>
                                    <td className="text-right tabular-nums">
                                        {summary.memoryBound == null ? '∞' : compact(summary.memoryBound)}
                                    </td>
                                    <td className="text-right tabular-nums">{compact(summary.premature)}</td>
                                    <td className="text-right tabular-nums">
                                        {rate == null ? '–' : `${compact(rate)}/s`}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </Panel>
            <div className="grid grid-cols-2 gap-2">
                <Panel title="Arc recall over the stream">
                    <LineChart
                        series={series((m) => m.arcRecall)}
                        width={half - 16}
                        height={150}
                        xLabel="items"
                        yDomain={qualityDomain}
                    />
                </Panel>
                <Panel title="Arc precision over the stream">
                    <LineChart
                        series={series((m) => m.arcPrecision)}
                        width={half - 16}
                        height={150}
                        xLabel="items"
                        yDomain={qualityDomain}
                    />
                </Panel>
                <Panel title="Keys buffered">
                    <LineChart series={series((m) => m.memoryUsed)} width={half - 16} height={130} xLabel="items" />
                </Panel>
                <Panel title="Premature evictions">
                    <LineChart series={series((m) => m.premature)} width={half - 16} height={130} xLabel="items" />
                </Panel>
            </div>
        </div>
    );
};

export default CompareResults;
