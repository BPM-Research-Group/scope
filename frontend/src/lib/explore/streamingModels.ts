import type { ModelKind, OcDfgModel } from '~/types/streaming.types';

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

/** The structure of a model without its counts: changes of it are what a viewer wants to see. */
export const structureKey = (kind: ModelKind, data: unknown): string => {
    if (data == null) return '';
    if (kind === 'ocpt') return JSON.stringify((data as { hierarchy?: unknown }).hierarchy ?? null);
    const model = data as OcDfgModel;
    return Object.entries(model.object_type_to_dfg ?? {})
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
            ([ot, dfg]) =>
                `${ot}:${dfg.directly_follows_relations
                    .map(([[a, b]]) => `${a}>${b}`)
                    .sort()
                    .join(
                        ','
                    )}|${[...dfg.start_activities].sort().join(',')}|${[...dfg.end_activities].sort().join(',')}`
        )
        .join(';');
};

/** Indices of a history whose model's structure differs from the one before. */
export const changeIndices = (keys: string[]): number[] =>
    keys.flatMap((key, i) => (i > 0 && key !== keys[i - 1] ? [i] : []));
