import { useMemo, useRef } from 'react';
import { scaleOrdinal } from '@visx/scale';
import OcdfgView from '~/components/explore/streaming/OcdfgView';
import OCPT from '~/components/ocpt/OCPT';
import type { Skeleton } from '~/lib/explore/ocdfgLayout';
import { addIdsToTree } from '~/lib/ocpt/ocptAddIds';
import type { ModelKind, OcDfgModel } from '~/types/streaming.types';

interface ModelViewProps {
    kind: ModelKind;
    data: unknown;
    /** For OC-DFGs: the union of the models of the run, which fixes the layout. */
    skeleton?: Skeleton;
    reference?: unknown;
    /** For OC-DFGs: draw the difference to the reference. */
    showDiff?: boolean;
    colorOf: (objectType: string) => string;
    width: number;
    height: number;
    /** The small view inside a node. */
    compact?: boolean;
    /** For OC-DFGs: share of the arcs drawn, most frequent first. */
    pathShare?: number;
    onPathShare?: (share: number) => void;
}

/** Share of OC-DFG arcs drawn by default. */
export const DEFAULT_PATH_SHARE = 0.3;

interface OcptData {
    ots: string[];
    hierarchy: unknown;
}

/**
 * The OCPT drawn by the OCPT viewer, with the pipeline's object type colors. The tree object is
 * kept as long as the tree is the same, so emissions that do not change it do not redraw it.
 */
const LiveOcpt = ({
    data,
    colorOf,
    width,
    height,
}: {
    data: OcptData;
    colorOf: (ot: string) => string;
    width: number;
    height: number;
}) => {
    const json = JSON.stringify(data.hierarchy);
    const cache = useRef<{ json: string; tree: ReturnType<typeof addIdsToTree> } | null>(null);
    if (cache.current?.json !== json) cache.current = { json, tree: addIdsToTree(data.hierarchy as never) };
    const tree = cache.current.tree;
    const otsKey = data.ots.join(',');
    const colorScale = useMemo(
        () => scaleOrdinal<string, string>({ domain: data.ots, range: data.ots.map(colorOf) }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [otsKey, colorOf]
    );
    return (
        <div style={{ width, height }} className="relative nodrag nowheel bg-white rounded">
            <OCPT treeData={tree} colorScale={colorScale} filteredObjectTypes={[]} showDetails={true} fitToContainer />
        </div>
    );
};

/** Renders an emitted model by its kind. */
const ModelView = ({
    kind,
    data,
    skeleton,
    reference,
    showDiff,
    colorOf,
    width,
    height,
    compact,
    pathShare = DEFAULT_PATH_SHARE,
    onPathShare,
}: ModelViewProps) => {
    if (kind === 'ocdfg') {
        if (!skeleton) return null;
        return (
            <OcdfgView
                model={data as OcDfgModel}
                skeleton={skeleton}
                reference={reference as OcDfgModel | undefined}
                showDiff={showDiff}
                colorOf={colorOf}
                width={width}
                height={height}
                compact={compact}
                pathShare={pathShare}
                onPathShare={onPathShare}
            />
        );
    }
    const ocpt = data as OcptData | undefined;
    if (!ocpt?.hierarchy) return <p className="text-[10px] text-slate-400 italic">No tree yet</p>;
    return <LiveOcpt data={ocpt} colorOf={colorOf} width={width} height={height} />;
};

export default ModelView;
