import dagre from '@dagrejs/dagre';
import type { OcDfgModel } from '~/types/streaming.types';

/**
 * Layout of object-centric directly-follows graphs in the notation of OC-PM (Berti and van der
 * Aalst): one node per activity shared by all object types, one arc per object type and
 * directly-follows pair in the color of the object type, and a start and an end node per object
 * type connected to its start and end activities.
 *
 * Live models change with every emission. To keep the picture still, the layout is computed for
 * the union (the "skeleton") of all models seen so far, so a model only shows or hides parts of a
 * fixed drawing, and the layout changes only when something entirely new appears.
 */

export interface Skeleton {
    objectTypes: string[];
    activities: string[];
    /** Arc keys `ot|a|b`, including self-loops. */
    arcs: string[];
    /** Start arc keys `ot|a`. */
    starts: string[];
    /** End arc keys `ot|a`. */
    ends: string[];
    /** The largest arc count seen, for stroke widths that do not jump. */
    maxCount: number;
    /** The largest count seen of each arc. */
    arcCounts: Record<string, number>;
    /** Arcs where a model and its reference ever disagreed; kept in the layout of the difference overlay. */
    differing?: string[];
}

export const arcKey = (ot: string, a: string, b: string) => `${ot}|${a}|${b}`;
export const markerKey = (ot: string, a: string) => `${ot}|${a}`;

/** The union of models: everything that appeared in any of them. */
export const skeletonOf = (models: (OcDfgModel | null | undefined)[]): Skeleton => {
    const objectTypes = new Set<string>();
    const activities = new Set<string>();
    const arcs = new Set<string>();
    const starts = new Set<string>();
    const ends = new Set<string>();
    let maxCount = 1;
    const arcCounts: Record<string, number> = {};
    for (const model of models) {
        for (const [ot, dfg] of Object.entries(model?.object_type_to_dfg ?? {})) {
            objectTypes.add(ot);
            for (const activity of Object.keys(dfg.activities)) activities.add(activity);
            for (const [[a, b], count] of dfg.directly_follows_relations) {
                activities.add(a);
                activities.add(b);
                const key = arcKey(ot, a, b);
                arcs.add(key);
                if (count > (arcCounts[key] ?? 0)) arcCounts[key] = count;
                if (count > maxCount) maxCount = count;
            }
            for (const a of dfg.start_activities) {
                activities.add(a);
                starts.add(markerKey(ot, a));
            }
            for (const a of dfg.end_activities) {
                activities.add(a);
                ends.add(markerKey(ot, a));
            }
        }
    }
    return {
        objectTypes: [...objectTypes].sort(),
        activities: [...activities].sort(),
        arcs: [...arcs].sort(),
        starts: [...starts].sort(),
        ends: [...ends].sort(),
        maxCount,
        arcCounts,
    };
};

/**
 * The most frequent share of the arcs (0..1) by their largest count seen, as the paths slider of
 * OC-PM: dense logs are unreadable with every arc. The selection depends on the skeleton only,
 * so it does not change while scrubbing.
 */
export const selectArcs = (s: Skeleton, share: number, withDiffering = false): string[] => {
    if (share >= 1) return s.arcs;
    const kept = withDiffering ? (s.differing ?? []) : [];
    const ranked = [...s.arcs].sort((a, b) => (s.arcCounts[b] ?? 0) - (s.arcCounts[a] ?? 0) || a.localeCompare(b));
    return [...new Set([...ranked.slice(0, Math.ceil(ranked.length * share)), ...kept])].sort();
};

/** Identifies what a layout depends on; layouts are recomputed only when it changes. */
export const layoutSignature = (s: Skeleton, arcs: string[], markers: boolean) =>
    [
        s.objectTypes.join(','),
        s.activities.join(','),
        arcs.join(','),
        markers ? s.starts.join(',') : '',
        markers ? s.ends.join(',') : '',
    ].join('#');

export interface Point {
    x: number;
    y: number;
}

export interface LaidOutNode {
    id: string;
    kind: 'activity' | 'start' | 'end';
    label: string;
    objectType?: string;
    /** Center. */
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface LaidOutEdge {
    key: string;
    kind: 'arc' | 'start' | 'end';
    objectType: string;
    source: string;
    target: string;
    points: Point[];
    /** Index among the parallel edges of other object types between the same nodes. */
    lane: number;
    lanes: number;
}

export interface Layout {
    nodes: Record<string, LaidOutNode>;
    edges: Record<string, LaidOutEdge>;
    width: number;
    height: number;
}

export const activityId = (a: string) => `act:${a}`;
export const startId = (ot: string) => `start:${ot}`;
export const endId = (ot: string) => `end:${ot}`;

const ACTIVITY_HEIGHT = 30;
const MARKER_HEIGHT = 22;
const textWidth = (text: string, perChar: number) => Math.max(60, text.length * perChar + 24);

/**
 * Lays out the activities, the given arcs and, with `markers`, the start and end nodes of the
 * object types (otherwise starts and ends are drawn as badges on the activities).
 */
export const layoutSkeleton = (s: Skeleton, arcs: string[] = s.arcs, markers = true): Layout => {
    const g = new dagre.graphlib.Graph({ multigraph: true });
    g.setGraph({ rankdir: 'TB', nodesep: 28, edgesep: 8, ranksep: 46, marginx: 16, marginy: 16 });
    g.setDefaultEdgeLabel(() => ({}));

    const nodes: Record<string, LaidOutNode> = {};
    const add = (node: Omit<LaidOutNode, 'x' | 'y'>) => {
        nodes[node.id] = { ...node, x: 0, y: 0 };
        g.setNode(node.id, { width: node.width, height: node.height });
    };
    for (const a of s.activities) {
        add({ id: activityId(a), kind: 'activity', label: a, width: textWidth(a, 6.6), height: ACTIVITY_HEIGHT });
    }
    const starts = markers ? s.starts : [];
    const ends = markers ? s.ends : [];
    const withStart = new Set(starts.map((k) => k.split('|')[0]));
    const withEnd = new Set(ends.map((k) => k.split('|')[0]));
    for (const ot of s.objectTypes) {
        if (withStart.has(ot)) {
            add({
                id: startId(ot),
                kind: 'start',
                label: ot,
                objectType: ot,
                width: textWidth(ot, 6),
                height: MARKER_HEIGHT,
            });
        }
        if (withEnd.has(ot)) {
            add({
                id: endId(ot),
                kind: 'end',
                label: ot,
                objectType: ot,
                width: textWidth(ot, 6),
                height: MARKER_HEIGHT,
            });
        }
    }

    const edges: Record<string, LaidOutEdge> = {};
    const addEdge = (key: string, kind: LaidOutEdge['kind'], objectType: string, source: string, target: string) => {
        edges[key] = { key, kind, objectType, source, target, points: [], lane: 0, lanes: 1 };
        if (source !== target) g.setEdge(source, target, {}, key);
    };
    for (const key of arcs) {
        const [ot, a, b] = key.split('|');
        addEdge(`arc|${key}`, 'arc', ot, activityId(a), activityId(b));
    }
    for (const key of starts) {
        const [ot, a] = key.split('|');
        addEdge(`start|${key}`, 'start', ot, startId(ot), activityId(a));
    }
    for (const key of ends) {
        const [ot, a] = key.split('|');
        addEdge(`end|${key}`, 'end', ot, activityId(a), endId(ot));
    }

    dagre.layout(g);

    for (const id of Object.keys(nodes)) {
        const { x, y } = g.node(id);
        nodes[id].x = x;
        nodes[id].y = y;
    }
    // Parallel edges of different object types between the same two nodes get separate lanes.
    const groups = new Map<string, LaidOutEdge[]>();
    for (const edge of Object.values(edges)) {
        if (edge.source !== edge.target) {
            edge.points = (g.edge({ v: edge.source, w: edge.target, name: edge.key }).points ?? []).map((p: Point) => ({
                x: p.x,
                y: p.y,
            }));
        }
        const pair = [edge.source, edge.target].sort().join('→');
        groups.set(pair, [...(groups.get(pair) ?? []), edge]);
    }
    for (const group of groups.values()) {
        group.sort((a, b) => a.objectType.localeCompare(b.objectType) || a.key.localeCompare(b.key));
        group.forEach((edge, i) => {
            edge.lane = i;
            edge.lanes = group.length;
        });
    }
    const graph = g.graph();
    return { nodes, edges, width: graph.width ?? 0, height: graph.height ?? 0 };
};

/** Shifts a polyline sideways (perpendicular to its overall direction). */
export const offsetPoints = (points: Point[], offset: number): Point[] => {
    if (offset === 0 || points.length < 2) return points;
    const first = points[0];
    const last = points[points.length - 1];
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    return points.map((p) => ({ x: p.x + nx * offset, y: p.y + ny * offset }));
};

/** Index of a model for drawing: what is present and how often. */
export interface ModelIndex {
    arcs: Map<string, number>;
    starts: Set<string>;
    ends: Set<string>;
    /** Per activity, its count per object type. */
    activities: Map<string, Record<string, number>>;
}

export const indexModel = (model: OcDfgModel | null | undefined): ModelIndex => {
    const index: ModelIndex = { arcs: new Map(), starts: new Set(), ends: new Set(), activities: new Map() };
    for (const [ot, dfg] of Object.entries(model?.object_type_to_dfg ?? {})) {
        for (const [activity, count] of Object.entries(dfg.activities)) {
            index.activities.set(activity, { ...(index.activities.get(activity) ?? {}), [ot]: count });
        }
        for (const [[a, b], count] of dfg.directly_follows_relations) index.arcs.set(arcKey(ot, a, b), count);
        for (const a of dfg.start_activities) index.starts.add(markerKey(ot, a));
        for (const a of dfg.end_activities) index.ends.add(markerKey(ot, a));
    }
    return index;
};

/** Whether an edge of the layout is present in a model, and its count. */
export const edgePresence = (edge: LaidOutEdge, index: ModelIndex): number | null => {
    const key = edge.key.slice(edge.key.indexOf('|') + 1);
    if (edge.kind === 'arc') return index.arcs.get(key) ?? null;
    if (edge.kind === 'start') return index.starts.has(key) ? 1 : null;
    return index.ends.has(key) ? 1 : null;
};

/** Arcs (`ot|a|b`) in which any model differs from its reference. */
export const differingArcs = (pairs: [OcDfgModel | null | undefined, OcDfgModel | null | undefined][]): string[] => {
    const keys = (model: OcDfgModel | null | undefined) =>
        new Set(
            Object.entries(model?.object_type_to_dfg ?? {}).flatMap(([ot, dfg]) =>
                dfg.directly_follows_relations.map(([[a, b]]) => arcKey(ot, a, b))
            )
        );
    const differing = new Set<string>();
    for (const [model, reference] of pairs) {
        if (!model || !reference) continue;
        const own = keys(model);
        const ref = keys(reference);
        for (const k of ref) if (!own.has(k)) differing.add(k);
        for (const k of own) if (!ref.has(k)) differing.add(k);
    }
    return [...differing].sort();
};
