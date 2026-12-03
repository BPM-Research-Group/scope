import { modelOf } from '~/stores/streamingStore';
import { arcsOf } from '~/lib/explore/streamingModels';
import { type EvalReport, memoryValue, type OcDfgModel } from '~/types/streaming.types';

/** Measures of one checkpoint of an evaluation report. */
export interface CheckpointMetrics {
    position: number;
    /** 1 if the models equal the reference models, 0 if not, null without reference. */
    agrees: number | null;
    /** Share of the OC-DFG's arcs that the reference has. */
    arcPrecision: number | null;
    /** Share of the reference OC-DFG's arcs that the OC-DFG has. */
    arcRecall: number | null;
    /** Keys in all buffers. */
    memoryUsed: number;
    memoryBound: number | null;
    /** Premature evictions in all buffers so far. */
    premature: number;
    stepMillis: number;
}

const share = (part: number, whole: number) => (whole === 0 ? 1 : part / whole);

export const checkpointMetrics = (report: EvalReport): CheckpointMetrics[] =>
    report.checkpoints.map((checkpoint) => {
        const model = modelOf(checkpoint.models, 'ocdfg') as OcDfgModel | undefined;
        const reference = modelOf(checkpoint.reference_models, 'ocdfg') as OcDfgModel | undefined;
        let arcPrecision = null;
        let arcRecall = null;
        if (model && reference) {
            const own = arcsOf(model);
            const ref = arcsOf(reference);
            const common = [...own].filter((a) => ref.has(a)).length;
            arcPrecision = share(common, own.size);
            arcRecall = share(common, ref.size);
        }
        return {
            position: checkpoint.position,
            agrees: checkpoint.agrees == null ? null : checkpoint.agrees ? 1 : 0,
            arcPrecision,
            arcRecall,
            memoryUsed: checkpoint.buffers.reduce((n, b) => n + b.size, 0),
            memoryBound: memoryValue(checkpoint.memory),
            premature: checkpoint.buffers.reduce((n, b) => n + (b.stats.premature ?? 0), 0),
            stepMillis: checkpoint.step_nanos / 1e6,
        };
    });

/** One row of a sweep: the measures of a whole run. */
export interface RunSummary {
    /** Share of checkpoints whose models equal the reference models. */
    agreementRate: number | null;
    meanArcPrecision: number | null;
    meanArcRecall: number | null;
    memoryBound: number | null;
    premature: number;
    stepMillis: number;
}

const mean = (values: (number | null)[]): number | null => {
    const present = values.filter((v): v is number => v != null);
    return present.length === 0 ? null : present.reduce((a, b) => a + b, 0) / present.length;
};

export const summarizeReport = (report: EvalReport): RunSummary => {
    const metrics = checkpointMetrics(report);
    const last = metrics[metrics.length - 1];
    return {
        agreementRate: mean(metrics.map((m) => m.agrees)),
        meanArcPrecision: mean(metrics.map((m) => m.arcPrecision)),
        meanArcRecall: mean(metrics.map((m) => m.arcRecall)),
        memoryBound: last?.memoryBound ?? null,
        premature: last?.premature ?? 0,
        stepMillis: metrics.reduce((n, m) => n + m.stepMillis, 0),
    };
};

/** Parses a list of capacities like "50, 100 500". */
export const parseCapacities = (text: string): number[] =>
    [
        ...new Set(
            text
                .split(/[\s,;]+/)
                .map(Number)
                .filter((n) => Number.isInteger(n) && n > 0)
        ),
    ].sort((a, b) => a - b);

/** Offers a file for download. */
export const downloadJson = (name: string, value: unknown) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
};

/** Arc recall per object type at each checkpoint (null where the reference lacks the type). */
export const recallPerType = (
    report: EvalReport
): { objectTypes: string[]; rows: Record<string, (number | null)[]> } => {
    const rows: Record<string, (number | null)[]> = {};
    const types = new Set<string>();
    for (const checkpoint of report.checkpoints) {
        const reference = modelOf(checkpoint.reference_models, 'ocdfg') as OcDfgModel | undefined;
        for (const ot of Object.keys(reference?.object_type_to_dfg ?? {})) types.add(ot);
    }
    const objectTypes = [...types].sort();
    for (const ot of objectTypes) rows[ot] = [];
    for (const checkpoint of report.checkpoints) {
        const model = modelOf(checkpoint.models, 'ocdfg') as OcDfgModel | undefined;
        const reference = modelOf(checkpoint.reference_models, 'ocdfg') as OcDfgModel | undefined;
        for (const ot of objectTypes) {
            const ref = reference?.object_type_to_dfg[ot]?.directly_follows_relations ?? [];
            if (ref.length === 0) {
                rows[ot].push(null);
                continue;
            }
            const own = new Set(
                (model?.object_type_to_dfg[ot]?.directly_follows_relations ?? []).map(([[a, b]]) => `${a}|${b}`)
            );
            rows[ot].push(ref.filter(([[a, b]]) => own.has(`${a}|${b}`)).length / ref.length);
        }
    }
    return { objectTypes, rows };
};

export interface MissingArc {
    objectType: string;
    from: string;
    to: string;
    /** Checkpoints where the reference has the arc. */
    inReference: number;
    /** Of those, the checkpoints where the model lacks it. */
    missing: number;
    /** Position of the first checkpoint that lacks it. */
    firstMissing: number;
}

/** The reference arcs the model lacks most often, most often first. */
export const missingArcs = (report: EvalReport): MissingArc[] => {
    const arcs = new Map<string, MissingArc>();
    for (const checkpoint of report.checkpoints) {
        const model = modelOf(checkpoint.models, 'ocdfg') as OcDfgModel | undefined;
        const reference = modelOf(checkpoint.reference_models, 'ocdfg') as OcDfgModel | undefined;
        for (const [ot, dfg] of Object.entries(reference?.object_type_to_dfg ?? {})) {
            const own = new Set(
                (model?.object_type_to_dfg[ot]?.directly_follows_relations ?? []).map(([[a, b]]) => `${a}|${b}`)
            );
            for (const [[from, to]] of dfg.directly_follows_relations) {
                const key = `${ot}|${from}|${to}`;
                const arc = arcs.get(key) ?? {
                    objectType: ot,
                    from,
                    to,
                    inReference: 0,
                    missing: 0,
                    firstMissing: -1,
                };
                arc.inReference += 1;
                if (!own.has(`${from}|${to}`)) {
                    arc.missing += 1;
                    if (arc.firstMissing < 0) arc.firstMissing = checkpoint.position;
                }
                arcs.set(key, arc);
            }
        }
    }
    return [...arcs.values()]
        .filter((a) => a.missing > 0)
        .sort((a, b) => b.missing / b.inReference - a.missing / a.inReference || b.missing - a.missing);
};

/** Fill of each buffer (size / capacity) at each checkpoint. */
export const bufferFill = (report: EvalReport): Record<string, (number | null)[]> => {
    const fill: Record<string, (number | null)[]> = {};
    report.checkpoints.forEach((checkpoint, i) => {
        for (const buffer of checkpoint.buffers) {
            fill[buffer.name] ??= Array(i).fill(null);
            fill[buffer.name].push(buffer.capacity ? buffer.size / buffer.capacity : null);
        }
    });
    return fill;
};

/** Items per second over the whole run. */
export const throughput = (report: EvalReport): number | null => {
    const seconds = report.checkpoints.reduce((n, c) => n + c.step_nanos, 0) / 1e9;
    return seconds > 0 ? report.items / seconds : null;
};

/** The smallest capacity whose mean arc recall (else agreement) reaches the target, per heuristic. */
export const smallestSufficient = <T extends { heuristic: string; capacity: number; summary: RunSummary }>(
    rows: T[],
    target: number
): Record<string, number | null> => {
    const result: Record<string, number | null> = {};
    for (const row of [...rows].sort((a, b) => a.capacity - b.capacity)) {
        result[row.heuristic] ??= null;
        const quality = row.summary.meanArcRecall ?? row.summary.agreementRate;
        if (result[row.heuristic] == null && quality != null && quality >= target) result[row.heuristic] = row.capacity;
    }
    return result;
};
