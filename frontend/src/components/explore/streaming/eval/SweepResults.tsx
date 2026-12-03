import { SERIES_COLORS } from '~/components/explore/streaming/eval/OverTimeResults';
import { compact, Kpi, Panel, percent, shareColor } from '~/components/explore/streaming/eval/Parts';
import LineChart, { type Series } from '~/components/explore/streaming/LineChart';
import { type RunSummary, smallestSufficient } from '~/lib/explore/streamingEval';
import type { EvalReport } from '~/types/streaming.types';

export interface SweepRow {
    heuristic: string;
    capacity: number;
    summary: RunSummary;
    report: EvalReport;
}

interface SweepResultsProps {
    rows: SweepRow[];
    heuristics: string[];
    buffer: string;
    /** Mean recall a capacity must reach to suffice. */
    target: number;
    width: number;
}

/** Quality and cost of one buffer's capacities and heuristics. */
const SweepResults = ({ rows, heuristics, buffer, target, width }: SweepResultsProps) => {
    const usesRecall = rows.some((r) => r.summary.meanArcRecall != null);
    const quality = (r: SweepRow) => (usesRecall ? r.summary.meanArcRecall : r.summary.agreementRate);
    const sufficient = smallestSufficient(rows, target);
    const series = (value: (r: SweepRow) => number | null): Series[] =>
        heuristics.map((heuristic, i) => ({
            label: heuristic,
            color: SERIES_COLORS[i % SERIES_COLORS.length],
            points: rows
                .filter((r) => r.heuristic === heuristic)
                .sort((a, b) => a.capacity - b.capacity)
                .map((r) => ({ x: r.capacity, y: value(r) })),
        }));
    const third = (width - 16) / 3;
    const capacities = [...new Set(rows.map((r) => r.capacity))].sort((a, b) => a - b);
    const lowest = Math.min(1, target, ...rows.map((r) => quality(r) ?? 1));
    const qualityDomain: [number, number] = [Math.max(0, Math.floor((lowest - 0.01) * 20) / 20), 1];

    return (
        <div className="flex flex-col gap-2">
            <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
                {heuristics.map((heuristic) => (
                    <Kpi
                        key={heuristic}
                        label={`${heuristic}: ≥ ${percent(target, 0)} from`}
                        value={sufficient[heuristic] == null ? 'not reached' : `${buffer} = ${sufficient[heuristic]}`}
                        tone={sufficient[heuristic] == null ? 'bad' : 'good'}
                        hint={`Smallest capacity of ${buffer} whose mean ${usesRecall ? 'arc recall' : 'agreement'} reaches the target`}
                    />
                ))}
            </div>
            <div className="grid grid-cols-3 gap-2">
                <Panel title={usesRecall ? 'Mean arc recall' : 'Equal to reference'}>
                    <LineChart
                        series={series(quality)}
                        width={third - 16}
                        height={150}
                        xLabel={`capacity of ${buffer}`}
                        yDomain={qualityDomain}
                        logX
                        xTicks={capacities}
                        guide={target}
                    />
                </Panel>
                <Panel title="Premature evictions">
                    <LineChart
                        series={series((r) => r.summary.premature)}
                        width={third - 16}
                        height={150}
                        xLabel={`capacity of ${buffer}`}
                        logX
                        xTicks={capacities}
                    />
                </Panel>
                <Panel title="Run time (ms)">
                    <LineChart
                        series={series((r) => r.summary.stepMillis)}
                        width={third - 16}
                        height={150}
                        xLabel={`capacity of ${buffer}`}
                        logX
                        xTicks={capacities}
                    />
                </Panel>
            </div>
            <Panel title="All runs">
                <table className="w-full text-[10px]">
                    <thead className="text-slate-400 text-left">
                        <tr>
                            <th className="font-normal">heuristic</th>
                            <th className="font-normal text-right">capacity</th>
                            <th className="font-normal text-right">mean recall</th>
                            <th className="font-normal text-right">mean precision</th>
                            <th className="font-normal text-right">exact</th>
                            <th className="font-normal text-right">premature</th>
                            <th className="font-normal text-right">time</th>
                        </tr>
                    </thead>
                    <tbody>
                        {[...rows]
                            .sort((a, b) => a.heuristic.localeCompare(b.heuristic) || a.capacity - b.capacity)
                            .map((r) => (
                                <tr
                                    key={`${r.heuristic}-${r.capacity}`}
                                    className={`text-slate-600 ${sufficient[r.heuristic] === r.capacity ? 'bg-green-50 font-semibold' : ''}`}
                                >
                                    <td>{r.heuristic}</td>
                                    <td className="text-right tabular-nums">{r.capacity}</td>
                                    <td className="text-right tabular-nums">
                                        <span
                                            className="inline-block w-1.5 h-1.5 rounded-full mr-1"
                                            style={{ background: shareColor(quality(r) ?? 0) }}
                                        />
                                        {percent(r.summary.meanArcRecall)}
                                    </td>
                                    <td className="text-right tabular-nums">{percent(r.summary.meanArcPrecision)}</td>
                                    <td className="text-right tabular-nums">{percent(r.summary.agreementRate)}</td>
                                    <td className="text-right tabular-nums">{compact(r.summary.premature)}</td>
                                    <td className="text-right tabular-nums">{r.summary.stepMillis.toFixed(0)} ms</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </Panel>
        </div>
    );
};

export default SweepResults;
