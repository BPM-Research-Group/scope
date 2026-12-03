import { AxisBottom, AxisLeft } from '@visx/axis';
import { Group } from '@visx/group';
import { scaleLinear, scaleLog } from '@visx/scale';
import { LinePath } from '@visx/shape';

export interface Series {
    label: string;
    color: string;
    points: { x: number; y: number | null }[];
}

interface LineChartProps {
    series: Series[];
    width: number;
    height: number;
    xLabel?: string;
    /** Fixed y range, e.g. [0, 1] for shares. */
    yDomain?: [number, number];
    /** Logarithmic x axis (e.g. capacities). */
    logX?: boolean;
    /** A dashed horizontal line, e.g. a target. */
    guide?: number;
    /** Ticks of the x axis, e.g. the swept capacities. */
    xTicks?: number[];
}

const margin = { top: 8, right: 8, bottom: 28, left: 40 };

/** A small multi-series line chart with a legend. */
const LineChart = ({ series, width, height, xLabel, yDomain, logX, guide, xTicks }: LineChartProps) => {
    const points = series.flatMap((s) => s.points.filter((p) => p.y != null)) as { x: number; y: number }[];
    if (points.length === 0) return <p className="text-[10px] text-slate-400 italic">No data</p>;
    const innerWidth = width - margin.left - margin.right;
    const innerHeight = height - margin.top - margin.bottom;
    const xMax = Math.max(...points.map((p) => p.x));
    const xMin = Math.min(...points.map((p) => p.x));
    const xDomain: [number, number] = [xMin, xMax === xMin ? xMin + 1 : xMax];
    const x =
        logX && xMin > 0
            ? scaleLog({ domain: xDomain, range: [0, innerWidth] })
            : scaleLinear({ domain: xDomain, range: [0, innerWidth] });
    const y = scaleLinear({
        domain: yDomain ?? [0, Math.max(1, ...points.map((p) => p.y))],
        range: [innerHeight, 0],
        nice: !yDomain,
    });
    return (
        <div className="flex flex-col gap-1">
            <svg width={width} height={height}>
                <Group left={margin.left} top={margin.top}>
                    <AxisLeft scale={y} numTicks={4} tickLabelProps={{ fontSize: 8, fill: '#64748b' }} />
                    <AxisBottom
                        scale={x}
                        top={innerHeight}
                        numTicks={4}
                        tickValues={xTicks}
                        label={xLabel}
                        labelProps={{ fontSize: 8, fill: '#64748b', textAnchor: 'middle' }}
                        tickLabelProps={{ fontSize: 8, fill: '#64748b' }}
                    />
                    {guide != null && (
                        <line
                            x1={0}
                            x2={innerWidth}
                            y1={y(guide)}
                            y2={y(guide)}
                            stroke="#94a3b8"
                            strokeDasharray="3 3"
                        />
                    )}
                    {series.map((s) => (
                        <LinePath
                            key={s.label}
                            data={s.points.filter((p) => p.y != null) as { x: number; y: number }[]}
                            x={(p) => x(p.x)}
                            y={(p) => y(p.y)}
                            stroke={s.color}
                            strokeWidth={1.5}
                        />
                    ))}
                    {series.map((s) =>
                        s.points.length <= 12
                            ? s.points
                                  .filter((p) => p.y != null)
                                  .map((p) => (
                                      <circle
                                          key={`${s.label}-${p.x}`}
                                          cx={x(p.x)}
                                          cy={y(p.y!)}
                                          r={2.5}
                                          fill={s.color}
                                      />
                                  ))
                            : null
                    )}
                </Group>
            </svg>
            <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                {series.map((s) => (
                    <span key={s.label} className="flex items-center gap-1 text-[9px] text-slate-500">
                        <span className="inline-block w-2 h-0.5" style={{ background: s.color }} />
                        {s.label}
                    </span>
                ))}
            </div>
        </div>
    );
};

export default LineChart;
