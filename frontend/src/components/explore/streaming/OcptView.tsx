import { useEffect, useMemo, useRef, useState } from 'react';
import {
    layoutOcpt,
    type OcptData,
    type OcptLayout,
    ocptSignature,
    type Orientation,
    type PlacedNode,
} from '~/lib/explore/ocptLayout';

interface OcptViewProps {
    data: OcptData;
    colorOf: (objectType: string) => string;
    width: number;
    height: number;
    /** The small view inside a pipeline node: root left, no object type details, no zoom. */
    compact?: boolean;
}

const TRANSITION = '600ms cubic-bezier(0.4, 0, 0.2, 1)';
const GHOST_MILLIS = 1200;

const OPERATOR_SYMBOLS: Record<string, string> = {
    sequence: '→',
    xor: '×',
    parallel: '∧',
    loop: '↺',
};

const OPERATOR_NAMES: Record<string, string> = {
    sequence: 'Sequence',
    xor: 'Exclusive choice',
    parallel: 'Parallel',
    loop: 'Loop',
};

const EXHIBIT_NAMES: Record<string, string> = { div: 'divergent', con: 'convergent', def: 'deficient' };

/** Where an edge leaves a parent and enters a child. */
const edgePath = (parent: PlacedNode, child: PlacedNode, orientation: Orientation) => {
    if (orientation === 'vertical') {
        const x1 = parent.x;
        const y1 = parent.y + parent.height / 2;
        const x2 = child.x;
        const y2 = child.y - child.height / 2;
        const my = (y1 + y2) / 2;
        return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
    }
    const x1 = parent.x + parent.width / 2;
    const y1 = parent.y;
    const x2 = child.x - child.width / 2;
    const y2 = child.y;
    const mx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
};

/** Nodes that just left the tree stay a moment at their last place, fading out. */
const useGhosts = (layout: OcptLayout) => {
    const previous = useRef<OcptLayout | null>(null);
    const [ghosts, setGhosts] = useState<{ nodes: PlacedNode[]; parents: Record<string, PlacedNode> }>({
        nodes: [],
        parents: {},
    });
    useEffect(() => {
        const before = previous.current;
        previous.current = layout;
        if (!before) return;
        const removed = Object.values(before.nodes).filter((n) => !layout.nodes[n.key]);
        if (removed.length === 0) return;
        setGhosts({ nodes: removed, parents: before.nodes });
        const timer = setTimeout(() => setGhosts({ nodes: [], parents: {} }), GHOST_MILLIS);
        return () => clearTimeout(timer);
    }, [layout]);
    return ghosts;
};

const NodeShape = ({
    node,
    colorOf,
    compact,
}: {
    node: PlacedNode;
    colorOf: (ot: string) => string;
    compact?: boolean;
}) => {
    if (node.kind === 'operator') {
        return (
            <>
                <title>{OPERATOR_NAMES[node.label] ?? node.label}</title>
                <circle r={node.width / 2} fill="white" stroke="#334155" strokeWidth={1.5} />
                <text textAnchor="middle" dy="0.35em" fontSize={15} fill="#0f172a">
                    {OPERATOR_SYMBOLS[node.label] ?? node.label[0]}
                </text>
            </>
        );
    }
    if (node.kind === 'silent') {
        return (
            <>
                <title>silent activity (τ)</title>
                <rect
                    x={-node.width / 2}
                    y={-node.height / 2}
                    width={node.width}
                    height={node.height}
                    rx={2}
                    fill="#334155"
                />
                <text textAnchor="middle" dy="0.35em" fontSize={9} fill="white">
                    τ
                </text>
            </>
        );
    }
    const left = -node.width / 2;
    const top = -node.height / 2;
    return (
        <>
            <title>
                {node.label}
                {node.ots
                    .map(
                        (o) =>
                            `\n${o.ot}${o.exhibits?.length ? `: ${o.exhibits.map((e) => EXHIBIT_NAMES[e] ?? e).join(', ')}` : ''}`
                    )
                    .join('')}
            </title>
            <rect
                x={left}
                y={top}
                width={node.width}
                height={node.height}
                rx={4}
                fill="white"
                stroke="#334155"
                strokeWidth={1.2}
            />
            <text x={0} y={top + 12} textAnchor="middle" fontSize={10.5} fill="#0f172a">
                {node.label}
            </text>
            {compact
                ? node.ots.map((o, i) => (
                      <rect
                          key={o.ot}
                          x={i * 7 - (node.ots.length * 7) / 2}
                          y={top + 16}
                          width={5}
                          height={5}
                          fill={colorOf(o.ot)}
                      />
                  ))
                : node.ots.map((o, i) => (
                      <g key={o.ot} transform={`translate(${left + 6}, ${top + 22 + i * 11})`}>
                          <rect y={0} width={6} height={6} fill={colorOf(o.ot)} />
                          <text x={9} y={6} fontSize={8} fill="#334155">
                              <tspan fontWeight={600}>{o.ot}</tspan>
                              {o.exhibits?.length ? <tspan fill="#64748b"> {o.exhibits.join(' ')}</tspan> : null}
                          </text>
                      </g>
                  ))}
        </>
    );
};

/**
 * A live object-centric process tree. Nodes keep their identity across emissions (see
 * `ocptLayout`), so when the miner restructures the tree, activities glide to their new places,
 * new nodes fade in and removed ones fade out; the view zooms smoothly as the tree grows.
 */
const OcptView = ({ data, colorOf, width, height, compact }: OcptViewProps) => {
    const [orientation, setOrientation] = useState<Orientation>(compact ? 'horizontal' : 'vertical');
    const signature = ocptSignature(data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const layout = useMemo(() => layoutOcpt(data, orientation, !compact), [signature, orientation, compact]);
    const ghosts = useGhosts(layout);
    const [view, setView] = useState({ k: 1, x: 0, y: 0 });
    const drag = useRef<{ x: number; y: number } | null>(null);
    const [dragging, setDragging] = useState(false);

    const toolbarHeight = compact ? 0 : 30;
    const area = { width: Math.max(0, width), height: Math.max(0, height - toolbarHeight) };
    const pad = compact ? 8 : 24;
    const { minX, minY, maxX, maxY } = layout.bounds;
    const fit = Math.min(
        (area.width - 2 * pad) / Math.max(1, maxX - minX),
        (area.height - 2 * pad) / Math.max(1, maxY - minY),
        compact ? 1 : 1.6
    );
    const k = Math.max(0.05, fit) * view.k;
    const tx = (area.width - (maxX - minX) * k) / 2 - minX * k + view.x;
    const ty = (area.height - (maxY - minY) * k) / 2 - minY * k + view.y;

    const nodes = layout.order.map((key) => layout.nodes[key]);

    return (
        <div className="flex flex-col select-none bg-white rounded" style={{ width, height }}>
            {!compact && (
                <div className="flex items-center gap-3 px-3 h-[30px] border-b text-[11px] text-slate-500">
                    {[...data.ots].sort().map((ot) => (
                        <span key={ot} className="flex items-center gap-1">
                            <span className="inline-block w-2 h-2" style={{ background: colorOf(ot) }} />
                            {ot}
                        </span>
                    ))}
                    <span className="ml-auto flex items-center gap-1">
                        Layout
                        <button
                            className={`nodrag px-1.5 rounded ${orientation === 'vertical' ? 'bg-slate-200 text-slate-800' : ''}`}
                            onClick={() => setOrientation('vertical')}
                        >
                            top-down
                        </button>
                        <button
                            className={`nodrag px-1.5 rounded ${orientation === 'horizontal' ? 'bg-slate-200 text-slate-800' : ''}`}
                            onClick={() => setOrientation('horizontal')}
                        >
                            left-right
                        </button>
                    </span>
                </div>
            )}
            <svg
                width={area.width}
                height={area.height}
                className={compact ? '' : `nodrag nowheel ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                onWheel={
                    compact
                        ? undefined
                        : (e) =>
                              setView((v) => ({
                                  ...v,
                                  k: Math.min(8, Math.max(0.2, v.k * (e.deltaY < 0 ? 1.1 : 0.9))),
                              }))
                }
                onPointerDown={
                    compact
                        ? undefined
                        : (e) => {
                              drag.current = { x: e.clientX, y: e.clientY };
                              setDragging(true);
                          }
                }
                onPointerMove={
                    compact
                        ? undefined
                        : (e) => {
                              if (!drag.current) return;
                              const dx = e.clientX - drag.current.x;
                              const dy = e.clientY - drag.current.y;
                              drag.current = { x: e.clientX, y: e.clientY };
                              setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
                          }
                }
                onPointerUp={() => {
                    drag.current = null;
                    setDragging(false);
                }}
                onPointerLeave={() => {
                    drag.current = null;
                    setDragging(false);
                }}
                onDoubleClick={compact ? undefined : () => setView({ k: 1, x: 0, y: 0 })}
            >
                <style>{`
                    @keyframes ocpt-in { from { opacity: 0; } }
                    @keyframes ocpt-out { to { opacity: 0; } }
                    .ocpt-in { animation: ocpt-in 500ms ease-out; }
                    .ocpt-out { animation: ocpt-out ${GHOST_MILLIS}ms ease-in forwards; }
                    .ocpt-move { transition: transform ${TRANSITION}; }
                    .ocpt-edge { transition: d ${TRANSITION}; }
                `}</style>
                {/* Fit (and the user's zoom) as a CSS transform, so it animates when the tree grows. */}
                <g
                    style={{
                        transform: `translate(${tx}px, ${ty}px) scale(${k})`,
                        transition: dragging ? undefined : `transform ${TRANSITION}`,
                    }}
                >
                    {ghosts.nodes.map((node) => {
                        const parent = node.parent ? ghosts.parents[node.parent] : null;
                        return (
                            <g key={`ghost-${node.key}`} className="ocpt-out" pointerEvents="none">
                                {parent && (
                                    <path
                                        d={edgePath(parent, node, orientation)}
                                        fill="none"
                                        stroke="#94a3b8"
                                        strokeDasharray="3 3"
                                    />
                                )}
                                <g transform={`translate(${node.x}, ${node.y})`} opacity={0.5}>
                                    <NodeShape node={node} colorOf={colorOf} compact={compact} />
                                </g>
                            </g>
                        );
                    })}
                    {nodes.map((node) =>
                        node.parent ? (
                            <path
                                key={`edge-${node.key}`}
                                className="ocpt-edge ocpt-in"
                                d={edgePath(layout.nodes[node.parent], node, orientation)}
                                fill="none"
                                stroke="#94a3b8"
                                strokeWidth={1.2}
                            />
                        ) : null
                    )}
                    {nodes.map((node) => (
                        <g
                            key={node.key}
                            className="ocpt-move"
                            style={{ transform: `translate(${node.x}px, ${node.y}px)` }}
                        >
                            <g className="ocpt-in">
                                <NodeShape node={node} colorOf={colorOf} compact={compact} />
                            </g>
                        </g>
                    ))}
                </g>
            </svg>
        </div>
    );
};

export default OcptView;
