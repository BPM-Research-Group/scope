/**
 * Layout of live object-centric process trees (`OcptFE`, as the online miner emits them).
 *
 * Every node gets a key that survives re-mining: a leaf is its activity, an operator its type and
 * the activities below it. A leaf that the miner moves elsewhere in the tree therefore keeps its
 * key and can be animated from its old to its new position. The layout is a tidy tree that
 * reserves the room of every leaf's label, top-down or root-left.
 */

export type Orientation = 'vertical' | 'horizontal';

export interface OcptObjectType {
    ot: string;
    exhibits?: string[];
}

/** A node of the emitted hierarchy. */
export interface OcptHierarchyNode {
    value:
        | string
        | { operator: string; identity?: unknown }
        | { activity: string; ots: OcptObjectType[]; isSilent?: boolean };
    children?: OcptHierarchyNode[];
}

export interface OcptData {
    ots: string[];
    hierarchy: OcptHierarchyNode;
}

export interface PlacedNode {
    key: string;
    kind: 'operator' | 'activity' | 'silent';
    /** Operator type or activity name. */
    label: string;
    ots: OcptObjectType[];
    depth: number;
    /** Center. */
    x: number;
    y: number;
    width: number;
    height: number;
    parent: string | null;
}

export interface OcptLayout {
    nodes: Record<string, PlacedNode>;
    /** Node keys from the root, depth first. */
    order: string[];
    bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const OPERATOR_SIZE = 26;
const SILENT_SIZE = 14;
/** Between neighbouring subtrees: labels side by side need more room than stacked rows. */
const SIBLING_GAP = { vertical: 12, horizontal: 5 };

const operatorOf = (value: OcptHierarchyNode['value']): string | null => {
    if (typeof value === 'string') return value;
    if ('operator' in value) return value.operator;
    return null;
};

/** Size of a leaf: the label, and in detailed views a line per object type. */
const leafSize = (label: string, ots: OcptObjectType[], detailed: boolean) => {
    const otWidth = detailed
        ? Math.max(0, ...ots.map((o) => `${o.ot} ${(o.exhibits ?? []).join(' ')}`.length * 5.4 + 14))
        : 0;
    return {
        width: Math.max(44, label.length * 6.4 + 18, otWidth),
        height: detailed ? 24 + ots.length * 11 : 24,
    };
};

interface Draft {
    key: string;
    kind: PlacedNode['kind'];
    label: string;
    ots: OcptObjectType[];
    width: number;
    height: number;
    children: Draft[];
    /** Activities below, for operator keys. */
    activities: string[];
}

const draftOf = (node: OcptHierarchyNode, detailed: boolean, path: string, used: Set<string>): Draft => {
    const operator = operatorOf(node.value);
    if (operator === null) {
        const value = node.value as { activity: string; ots: OcptObjectType[]; isSilent?: boolean };
        // The miner emits object types in no fixed order; sorted, they do not reshuffle between emissions.
        const ots = [...(value.ots ?? [])].sort((a, b) => a.ot.localeCompare(b.ot));
        const silent = !!value.isSilent || value.activity === '' || value.activity === 'tau';
        if (silent) {
            return {
                key: `tau:${path}`,
                kind: 'silent',
                label: 'τ',
                ots,
                width: SILENT_SIZE,
                height: SILENT_SIZE,
                children: [],
                activities: [],
            };
        }
        let key = `act:${value.activity}`;
        for (let i = 2; used.has(key); i++) key = `act:${value.activity}#${i}`;
        used.add(key);
        return {
            key,
            kind: 'activity',
            label: value.activity,
            ots,
            ...leafSize(value.activity, ots, detailed),
            children: [],
            activities: [value.activity],
        };
    }
    const children = (node.children ?? []).map((child, i) => draftOf(child, detailed, `${path}.${i}`, used));
    const activities = children.flatMap((c) => c.activities).sort();
    let key = `${operator}:${activities.join(',')}`;
    for (let i = 2; used.has(key); i++) key = `${operator}:${activities.join(',')}#${i}`;
    used.add(key);
    // Silent leaves are keyed by their parent: stable as long as the parent is.
    for (const [i, child] of children.entries()) if (child.kind === 'silent') child.key = `tau:${key}:${i}`;
    return {
        key,
        kind: 'operator',
        label: operator,
        ots: [],
        width: OPERATOR_SIZE,
        height: OPERATOR_SIZE,
        children,
        activities,
    };
};

export const layoutOcpt = (data: OcptData, orientation: Orientation, detailed: boolean): OcptLayout => {
    const root = draftOf(data.hierarchy, detailed, 'r', new Set());
    const vertical = orientation === 'vertical';
    // Breadth: across siblings (x when vertical); depth: from the root (y when vertical).
    const breadthOf = (d: Draft) => (vertical ? d.width : d.height);
    const depthGap = vertical ? 64 + (detailed ? 10 : 0) : 44;

    const nodes: Record<string, PlacedNode> = {};
    const order: string[] = [];
    /** Places a subtree from `start` on the breadth axis; returns its extent and center. */
    const place = (d: Draft, start: number, depth: number, parent: string | null): { end: number; center: number } => {
        order.push(d.key);
        let end = start;
        let center: number;
        if (d.children.length === 0) {
            end = start + breadthOf(d);
            center = start + breadthOf(d) / 2;
        } else {
            const centers: number[] = [];
            let cursor = start;
            for (const child of d.children) {
                const placed = place(child, cursor, depth + 1, d.key);
                centers.push(placed.center);
                cursor = placed.end + SIBLING_GAP[orientation];
            }
            end = Math.max(cursor - SIBLING_GAP[orientation], start + breadthOf(d));
            center = (centers[0] + centers[centers.length - 1]) / 2;
        }
        // Root-left: leaves start right of their column, so labels do not cover the edges.
        const depthPosition = vertical
            ? depth * depthGap
            : depth * depthGap + (d.kind === 'activity' ? d.width / 2 - 8 : 0);
        nodes[d.key] = {
            key: d.key,
            kind: d.kind,
            label: d.label,
            ots: d.ots,
            depth,
            x: vertical ? center : depthPosition,
            y: vertical ? depthPosition : center,
            width: d.width,
            height: d.height,
            parent,
        };
        return { end, center };
    };
    place(root, 0, 0, null);

    const all = Object.values(nodes);
    return {
        nodes,
        order,
        bounds: {
            minX: Math.min(...all.map((n) => n.x - n.width / 2)),
            minY: Math.min(...all.map((n) => n.y - n.height / 2)),
            maxX: Math.max(...all.map((n) => n.x + n.width / 2)),
            maxY: Math.max(...all.map((n) => n.y + n.height / 2)),
        },
    };
};

/** A structural signature of the tree: layouts are recomputed only when it changes. */
export const ocptSignature = (data: OcptData | null | undefined) => JSON.stringify(data?.hierarchy ?? null);
