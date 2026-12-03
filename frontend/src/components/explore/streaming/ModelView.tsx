import OcdfgView from '~/components/explore/streaming/OcdfgView';
import OcptView from '~/components/explore/streaming/OcptView';
import type { Skeleton } from '~/lib/explore/ocdfgLayout';
import type { OcptData } from '~/lib/explore/ocptLayout';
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
    return <OcptView data={ocpt} colorOf={colorOf} width={width} height={height} compact={compact} />;
};

export default ModelView;
