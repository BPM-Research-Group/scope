import { useMemo } from 'react';
import { scaleOrdinal } from '@visx/scale';
import LiveDf2Graph from '~/components/graph_visualization/LiveDf2Graph';
import OCPT from '~/components/ocpt/OCPT';
import { ocdfgToLiveGraph, summarizeOcdfg } from '~/lib/explore/streamingModels';
import { addIdsToTree } from '~/lib/ocpt/ocptAddIds';
import type { ModelKind, OcDfgModel } from '~/types/streaming.types';

interface ModelViewProps {
    kind: ModelKind;
    data: unknown;
    width: number;
    height: number;
    /** The compact view inside a node. */
    minimized?: boolean;
}

const TreePreview = ({ node, depth = 0 }: { node: any; depth?: number }) => {
    const isOperator = !!node.children;
    const label = isOperator ? node.value?.operator || 'op' : node.value?.activity;
    return (
        <div className="ml-2 border-l border-slate-200 pl-1 mt-0.5">
            <div className={`text-[9px] truncate ${isOperator ? 'font-bold text-blue-600' : 'text-slate-600'}`}>
                {label}
            </div>
            {node.children?.map((child: any, i: number) => <TreePreview key={i} node={child} depth={depth + 1} />)}
        </div>
    );
};

/** Renders an emitted model by its kind. */
const ModelView = ({ kind, data, width, height, minimized = false }: ModelViewProps) => {
    const graph = useMemo(() => (kind === 'ocdfg' ? ocdfgToLiveGraph(data as OcDfgModel) : null), [kind, data]);
    const tree = useMemo(() => {
        const hierarchy = kind === 'ocpt' ? (data as any)?.hierarchy : null;
        return hierarchy ? addIdsToTree(hierarchy) : null;
    }, [kind, data]);
    const colorScale = useMemo(() => scaleOrdinal<string, string>({ domain: [], range: [] }), []);

    if (kind === 'ocdfg') {
        const summary = summarizeOcdfg(data as OcDfgModel);
        return (
            <div className="flex flex-col gap-1">
                <div style={{ width, height }} className="relative">
                    <LiveDf2Graph data={graph} width={width} height={height} isMinimized={minimized} />
                </div>
                <p className="text-[9px] text-slate-400">
                    {summary.objectTypes} object types · {summary.activities} activities · {summary.arcs} arcs
                </p>
            </div>
        );
    }
    if (!tree) return <p className="text-[10px] text-slate-400 italic">No tree yet</p>;
    if (minimized) {
        return (
            <div className="bg-white rounded p-2 border border-slate-100 overflow-auto" style={{ maxHeight: height }}>
                <TreePreview node={(data as any).hierarchy} />
            </div>
        );
    }
    return (
        <div style={{ width, height }} className="relative">
            <OCPT treeData={tree} colorScale={colorScale} filteredObjectTypes={[]} showDetails={true} />
        </div>
    );
};

export default ModelView;
