import type { OcDfgModel } from '~/types/streaming.types';

/** The input of `LiveDf2Graph`: arcs keyed `a|b` (over all object types) and starts keyed `a|ot`. */
export interface LiveGraphData {
    ocdfg: Record<string, number>;
    activity_counts: Record<string, number>;
    start_activities: Record<string, number>;
    edge_types: Record<string, string>;
}

/**
 * Converts an OC-DFG (`models::dfg`) into the live graph format: arc counts are summed over
 * object types and every arc is colored by the object type with the largest count.
 */
export const ocdfgToLiveGraph = (model: OcDfgModel | undefined): LiveGraphData | null => {
    if (!model) return null;
    const ocdfg: Record<string, number> = {};
    const activity_counts: Record<string, number> = {};
    const start_activities: Record<string, number> = {};
    const edge_types: Record<string, string> = {};
    const best: Record<string, number> = {};
    for (const [ot, dfg] of Object.entries(model.object_type_to_dfg)) {
        for (const [activity, count] of Object.entries(dfg.activities)) {
            activity_counts[activity] = (activity_counts[activity] ?? 0) + count;
        }
        for (const [[a, b], count] of dfg.directly_follows_relations) {
            const key = `${a}|${b}`;
            ocdfg[key] = (ocdfg[key] ?? 0) + count;
            if (count > (best[key] ?? -1)) {
                best[key] = count;
                edge_types[key] = ot;
            }
        }
        for (const activity of dfg.start_activities) {
            start_activities[`${activity}|${ot}`] = 1;
            activity_counts[activity] ??= 0;
        }
    }
    return { ocdfg, activity_counts, start_activities, edge_types };
};

export interface OcDfgSummary {
    objectTypes: number;
    activities: number;
    arcs: number;
}

export const summarizeOcdfg = (model: OcDfgModel | undefined): OcDfgSummary => {
    const dfgs = Object.values(model?.object_type_to_dfg ?? {});
    return {
        objectTypes: dfgs.length,
        activities: new Set(dfgs.flatMap((d) => Object.keys(d.activities))).size,
        arcs: dfgs.reduce((n, d) => n + d.directly_follows_relations.length, 0),
    };
};

/** Arcs `(a, b, object type)` of an OC-DFG, as `a → b (ot)`. */
export const arcsOf = (model: OcDfgModel | undefined): Set<string> =>
    new Set(
        Object.entries(model?.object_type_to_dfg ?? {}).flatMap(([ot, dfg]) =>
            dfg.directly_follows_relations.map(([[a, b]]) => `${a} → ${b} (${ot})`)
        )
    );

export interface OcDfgDiff {
    /** Arcs of the reference that the model lacks. */
    missing: string[];
    /** Arcs of the model that the reference lacks. */
    extra: string[];
}

export const diffOcdfg = (model: OcDfgModel | undefined, reference: OcDfgModel | undefined): OcDfgDiff => {
    const own = arcsOf(model);
    const ref = arcsOf(reference);
    return {
        missing: [...ref].filter((a) => !own.has(a)).sort(),
        extra: [...own].filter((a) => !ref.has(a)).sort(),
    };
};
