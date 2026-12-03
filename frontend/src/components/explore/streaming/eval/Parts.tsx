import type { ReactNode } from 'react';

export const percent = (value: number | null | undefined, digits = 1) =>
    value == null ? '–' : `${(value * 100).toFixed(digits)}%`;

export const compact = (value: number | null | undefined) =>
    value == null ? '–' : Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);

/** A key figure. */
export const Kpi = ({
    label,
    value,
    hint,
    tone,
}: {
    label: string;
    value: ReactNode;
    hint?: string;
    tone?: 'good' | 'bad';
}) => (
    <div className="flex flex-col rounded border border-slate-200 bg-white px-2 py-1.5 min-w-0" title={hint}>
        <span className="text-[9px] uppercase tracking-wider text-slate-400 truncate">{label}</span>
        <span
            className={`text-sm font-semibold tabular-nums ${tone === 'good' ? 'text-green-700' : tone === 'bad' ? 'text-red-600' : 'text-slate-800'}`}
        >
            {value}
        </span>
    </div>
);

/** A titled panel of the results. */
export const Panel = ({
    title,
    hint,
    children,
    className = '',
}: {
    title: string;
    hint?: string;
    children: ReactNode;
    className?: string;
}) => (
    <section className={`flex flex-col gap-1 rounded border border-slate-200 bg-white p-2 min-w-0 ${className}`}>
        <h4 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{title}</h4>
        {hint && <p className="text-[9px] text-slate-400 leading-snug -mt-0.5">{hint}</p>}
        {children}
    </section>
);

/** Red (0) over amber to green (1). */
export const shareColor = (value: number) => {
    const hue = Math.max(0, Math.min(1, value)) * 120;
    return `hsl(${hue}, 65%, ${value >= 0.999 ? 42 : 52}%)`;
};

interface HeatmapProps {
    rows: { label: string; color?: string; values: (number | null)[] }[];
    /** The column positions, for the axis. */
    columns: number[];
    width: number;
}

/** Shares (0..1) per row and column, e.g. recall per object type and checkpoint. */
export const Heatmap = ({ rows, columns, width }: HeatmapProps) => {
    const labelWidth = 80;
    const cell = Math.max(1, (width - labelWidth) / Math.max(1, columns.length));
    return (
        <div className="flex flex-col gap-0.5">
            {rows.map((row) => (
                <div key={row.label} className="flex items-center" style={{ height: 14 }}>
                    <span
                        className="flex items-center gap-1 text-[9px] text-slate-600 truncate"
                        style={{ width: labelWidth }}
                    >
                        {row.color && (
                            <span
                                className="inline-block w-2 h-2 rounded-full shrink-0"
                                style={{ background: row.color }}
                            />
                        )}
                        {row.label}
                    </span>
                    {row.values.map((v, i) => (
                        <span
                            key={i}
                            className="h-full"
                            style={{ width: cell, background: v == null ? '#f1f5f9' : shareColor(v) }}
                            title={`item ${columns[i]}: ${v == null ? 'not in the reference' : percent(v)}`}
                        />
                    ))}
                </div>
            ))}
            <div className="flex justify-between text-[8px] text-slate-400" style={{ marginLeft: labelWidth }}>
                <span>item {compact(columns[0])}</span>
                <span className="flex items-center gap-1">
                    0%
                    <span
                        className="inline-block w-12 h-1.5 rounded"
                        style={{
                            background: `linear-gradient(to right, ${shareColor(0)}, ${shareColor(0.5)}, ${shareColor(1)})`,
                        }}
                    />
                    100% recall
                </span>
                <span>item {compact(columns[columns.length - 1])}</span>
            </div>
        </div>
    );
};
