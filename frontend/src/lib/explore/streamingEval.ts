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
