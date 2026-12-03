import type { Edge } from '@xyflow/react';
import type { ExploreNode } from '~/types/explore/nodes';
import type { AlgorithmInfo, RunConfig, RunRequest, StreamingCatalog } from '~/types/streaming.types';

/** Configuration an Online Miner node keeps in its node data (saved with pipelines). */
export interface OnlineMinerNodeConfig {
    streamConfig?: RunConfig;
    /** Run the unbounded reference run next to it. */
    compareReference?: boolean;
}

export const DEFAULT_ALGORITHM = 'df';

/** The configuration of an algorithm with every default: parameters and buffers. */
export const defaultRunConfig = (algorithm: AlgorithmInfo): RunConfig => ({
    algorithm: algorithm.key,
    params: algorithm.default_params,
    buffers: Object.fromEntries(
        algorithm.buffers.map((b) => [b.name, { capacity: b.default_capacity, heuristic: { name: 'fifo' } }])
    ),
    unbounded: false,
    track_premature: true,
});

export const algorithmOf = (catalog: StreamingCatalog | undefined, key: string | undefined) =>
    catalog?.algorithms.find((a) => a.key === key);

const minerConfig = (node: ExploreNode): OnlineMinerNodeConfig => node.data as OnlineMinerNodeConfig;

/** The run of an Online Miner node in a replay session. */
export const runRequestOf = (node: ExploreNode): RunRequest => {
    const { streamConfig, compareReference } = minerConfig(node);
    return {
        id: node.id,
        config: streamConfig ?? { algorithm: DEFAULT_ALGORITHM, track_premature: true },
        reference: compareReference ?? false,
    };
};

/** The Online Miner nodes fed by an Event Stream node. */
export const connectedMiners = (streamNodeId: string, nodes: ExploreNode[], edges: Edge[]): ExploreNode[] =>
    edges
        .filter((e) => e.source === streamNodeId)
        .map((e) => nodes.find((n) => n.id === e.target))
        .filter((n): n is ExploreNode => n?.type === 'onlineMinerNode');

/** The first upstream node of a type (following incoming edges). */
export const upstreamOfType = (
    nodeId: string,
    type: string,
    nodes: ExploreNode[],
    edges: Edge[],
    seen: Set<string> = new Set()
): ExploreNode | undefined => {
    if (seen.has(nodeId)) return undefined;
    seen.add(nodeId);
    for (const edge of edges.filter((e) => e.target === nodeId)) {
        const source = nodes.find((n) => n.id === edge.source);
        if (!source) continue;
        if (source.type === type) return source;
        const found = upstreamOfType(source.id, type, nodes, edges, seen);
        if (found) return found;
    }
    return undefined;
};

/** The OCEL file id of the Event Stream node upstream of a node. */
export const upstreamStreamFileId = (nodeId: string, nodes: ExploreNode[], edges: Edge[]): string | undefined =>
    upstreamOfType(nodeId, 'eventStreamNode', nodes, edges)?.data.assets[0]?.id;
