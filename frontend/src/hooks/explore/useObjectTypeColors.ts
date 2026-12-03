import { useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useExploreFlowStore } from '~/stores/exploreStore';
import { getDeterministicColor } from '~/lib/colors';
import { upstreamOfType } from '~/lib/explore/streaming';

type ColorMap = Record<string, string>;

const colorMapOf = (data: unknown): ColorMap => {
    const map = (data as { colorMap?: unknown } | undefined)?.colorMap;
    return map && typeof map === 'object' ? (map as ColorMap) : {};
};

/**
 * The color of each object type for a streaming node: the colors of its upstream Event Stream
 * (which the pipeline keeps in sync with the other nodes), overridden by the node's own color
 * map, with the pipeline's deterministic color as fallback.
 */
export const useObjectTypeColors = (nodeId: string): ((objectType: string) => string) => {
    const colors = useExploreFlowStore(
        useShallow((s) => {
            const stream = upstreamOfType(nodeId, 'eventStreamNode', s.nodes, s.edges);
            const own = s.nodes.find((n) => n.id === nodeId);
            return { ...colorMapOf(stream?.data), ...colorMapOf(own?.data) };
        })
    );
    return useCallback((objectType: string) => colors[objectType] ?? getDeterministicColor(objectType), [colors]);
};
