import { useMemo } from 'react';
import { compact, Heatmap, Kpi, Panel, percent } from '~/components/explore/streaming/eval/Parts';
import LineChart, { type Series } from '~/components/explore/streaming/LineChart';
import {
    bufferFill,
    checkpointMetrics,
    missingArcs,
    recallPerType,
    summarizeReport,
    throughput,
} from '~/lib/explore/streamingEval';
import type { EvalReport } from '~/types/streaming.types';

export const SERIES_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d'];

interface OverTimeResultsProps {
    report: EvalReport;
    width: number;
    colorOf: (objectType: string) => string;
}

/** One run against its unbounded reference, checkpoint by checkpoint. */
const OverTimeResults = ({ report, width, colorOf }: OverTimeResultsProps) => {
    const metrics = useMemo(() => checkpointMetrics(report), [report]);
    const summary = useMemo(() => summarizeReport(report), [report]);
    const perType = useMemo(() => recallPerType(report), [report]);
    const missing = useMemo(() => missingArcs(report), [report]);
    const fill = useMemo(() => bufferFill(report), [report]);
    const rate = throughput(report);
    const last = metrics[metrics.length - 1];
    const hasArcs = metrics.some((m) => m.arcRecall != null);
    const peak = Math.max(0, ...metrics.map((m) => m.memoryUsed));
    const half = (width - 8) / 2;
    const positions = metrics.map((m) => m.position);

    // The 0/1 agreement is a key figure; with arcs, the chart shows recall and precision only.
    const quality: Series[] = hasArcs
        ? [
              {
                  label: 'Arc recall',
                  color: SERIES_COLORS[0],
                  points: metrics.map((m) => ({ x: m.position, y: m.arcRecall })),
              },
              {
                  label: 'Arc precision',
                  color: SERIES_COLORS[1],
                  points: metrics.map((m) => ({ x: m.position, y: m.arcPrecision })),
              },
          ]
        : [
              {
                  label: 'Equal to reference',
                  color: SERIES_COLORS[2],
                  points: metrics.map((m) => ({ x: m.position, y: m.agrees })),
              },
          ];
    const lowest = Math.min(1, ...quality.flatMap((q) => q.points.map((p) => p.y ?? 1)));
    const qualityDomain: [number, number] = [Math.max(0, Math.floor((lowest - 0.01) * 20) / 20), 1];
    const cost: Series[] = [
        {
            label: 'Premature evictions',
            color: SERIES_COLORS[3],
            points: metrics.map((m) => ({ x: m.position, y: m.premature })),
        },
    ];
    const fillSeries: Series[] = Object.entries(fill).map(([name, values], i) => ({
        label: name,
        color: SERIES_COLORS[i % SERIES_COLORS.length],
        points: values.map((y, j) => ({ x: positions[j], y })),
    }));

    return (
        <div className="flex flex-col gap-2">
            <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))' }}>
                <Kpi
                    label="Mean arc recall"
                    value={percent(summary.meanArcRecall)}
                    hint="Share of the reference arcs the model has, averaged over checkpoints"
                />
                <Kpi
                    label="Mean arc precision"
                    value={percent(summary.meanArcPrecision)}
                    hint="Share of the model's arcs the reference has, averaged over checkpoints"
                />
                <Kpi
                    label="Final recall"
                    value={percent(last?.arcRecall)}
                    tone={last?.arcRecall === 1 ? 'good' : undefined}
                />
                <Kpi
                    label="Exact"
                    value={percent(summary.agreementRate)}
                    hint="Checkpoints whose models equal the reference models"
                />
                <Kpi
                    label="Premature evictions"
                    value={compact(summary.premature)}
                    tone={summary.premature > 0 ? 'bad' : 'good'}
                    hint="Evicted keys that came back later"
                />
                <Kpi
                    label="Peak keys / bound"
                    value={`${compact(peak)} / ${summary.memoryBound == null ? '∞' : compact(summary.memoryBound)}`}
                />
                <Kpi
                    label="Throughput"
                    value={rate == null ? '–' : `${compact(rate)}/s`}
                    hint="Items per second of the run (debug builds are slower)"
                />
            </div>
            <Panel
                title="Quality over the stream"
                hint="Against the unbounded run at the same position (y axis zoomed to the observed range)."
            >
                <LineChart series={quality} width={width - 16} height={150} xLabel="items" yDomain={qualityDomain} />
            </Panel>
            {perType.objectTypes.length > 0 && (
                <Panel
                    title="Arc recall per object type"
                    hint="Where in the stream and for which object type arcs are lost."
                >
                    <Heatmap
                        width={width - 16}
                        columns={positions}
                        rows={perType.objectTypes.map((ot) => ({
                            label: ot,
                            color: colorOf(ot),
                            values: perType.rows[ot],
                        }))}
                    />
                </Panel>
            )}
            <div className="grid grid-cols-2 gap-2">
                <Panel
                    title={`Most often missing arcs (${missing.length})`}
                    hint="Share of checkpoints whose reference has the arc but the model lacks it."
                >
                    {missing.length === 0 ? (
                        <p className="text-[10px] text-green-700">No arc of the reference is ever missing.</p>
                    ) : (
                        <div className="max-h-[220px] overflow-auto nowheel">
                            <table className="w-full text-[9px]">
                                <thead className="sticky top-0 bg-white text-slate-400 text-left">
                                    <tr>
                                        <th className="font-normal">arc</th>
                                        <th className="font-normal text-right">missing</th>
                                        <th className="font-normal text-right">first at</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {missing.slice(0, 40).map((arc) => (
                                        <tr key={`${arc.objectType}|${arc.from}|${arc.to}`} className="text-slate-600">
                                            <td
                                                className="truncate max-w-[200px]"
                                                title={`${arc.objectType}: ${arc.from} → ${arc.to}`}
                                            >
                                                <span
                                                    className="inline-block w-1.5 h-1.5 rounded-full mr-1"
                                                    style={{ background: colorOf(arc.objectType) }}
                                                />
                                                {arc.from} → {arc.to}
                                            </td>
                                            <td className="text-right tabular-nums">
                                                {percent(arc.missing / arc.inReference, 0)}
                                            </td>
                                            <td className="text-right tabular-nums">{compact(arc.firstMissing)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Panel>
                <Panel title="Cost">
                    <LineChart series={cost} width={half - 16} height={110} xLabel="items" />
                    {fillSeries.length > 0 && (
                        <>
                            <p className="text-[9px] text-slate-400">Buffer fill (keys / capacity)</p>
                            <LineChart
                                series={fillSeries}
                                width={half - 16}
                                height={100}
                                xLabel="items"
                                yDomain={[0, 1]}
                            />
                        </>
                    )}
                </Panel>
            </div>
        </div>
    );
};

export default OverTimeResults;
