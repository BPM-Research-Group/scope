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

/**
 * Pipelines saved before the streaming framework used `df2StreamMinerNode` (configuration of the
 * online OCPT miner, live DFG) and `ocptStreamMinerNode` (live OCPT). They become an Online Miner
 * running the OCPT miner with the same heuristics, and a Live Model showing the OCPT.
 */
export const migrateStreamingNode = (node: ExploreNode): ExploreNode => {
    const data = node.data as Record<string, any>;
    if (node.type === 'df2StreamMinerNode') {
        const { processedData: _, ...rest } = data;
        const unified = data.useUnifiedHeuristics ?? true;
        return {
            ...node,
            type: 'onlineMinerNode',
            data: {
                ...rest,
                nodeType: 'onlineMinerNode',
                streamConfig: {
                    algorithm: 'ocpt',
                    params: {
                        free_memory: true,
                        use_heuristics: data.useHeuristics ?? false,
                        heuristics: {
                            cleanup_interval: unified ? 1 : (data.cleanupInterval ?? 10000),
                            max_inactive_events: data.maxInactiveEvents ?? 1000,
                            end_hint_timeout: data.endHintTimeout ?? 200,
                            min_end_histogram_samples: data.minEndHistogramSamples ?? 100,
                            end_probability_threshold: data.endProbabilityThreshold ?? 0.9,
                            use_unified_heuristics: unified,
                        },
                    },
                },
            },
        } as unknown as ExploreNode;
    }
    if (node.type === 'ocptStreamMinerNode') {
        const { processedData: _, ...rest } = data;
        return {
            ...node,
            type: 'liveModelNode',
            data: { ...rest, nodeType: 'liveModelNode', modelKind: 'ocpt' },
        } as unknown as ExploreNode;
    }
    return node;
};

/** The Online Miner nodes connected directly into a node. */
export const minersInto = (nodeId: string, nodes: ExploreNode[], edges: Edge[]): ExploreNode[] =>
    edges
        .filter((e) => e.target === nodeId)
        .map((e) => nodes.find((n) => n.id === e.source))
        .filter((n): n is ExploreNode => n?.type === 'onlineMinerNode');

/** A short description of a run configuration, e.g. "OC-DFG · obj 300 lru". */
export const describeRun = (config: RunConfig | undefined, algorithm: AlgorithmInfo | undefined): string => {
    if (!config) return 'Online Miner';
    const label = algorithm?.label ?? config.algorithm;
    if (config.unbounded) return `${label} · unbounded`;
    if (algorithm?.kind === 'buffered') {
        const changed = algorithm.buffers
            .map((b) => ({ name: b.name, default: b.default_capacity, config: config.buffers?.[b.name] }))
            .filter((b) => b.config && (b.config.capacity !== b.default || b.config.heuristic.name !== 'fifo'))
            .map((b) => `${b.name} ${b.config!.capacity} ${b.config!.heuristic.name}`);
        return `${label} · ${changed.length > 0 ? changed.join(', ') : 'default buffers'}`;
    }
    const params = config.params as
        | { use_heuristics?: boolean; heuristics?: { use_unified_heuristics?: boolean } }
        | undefined;
    if (params?.use_heuristics !== undefined) {
        const kind = params.heuristics?.use_unified_heuristics === false ? 'classic' : 'unified';
        return `${label} · ${params.use_heuristics ? `${kind} heuristics` : 'no heuristics'}`;
    }
    return label;
};
