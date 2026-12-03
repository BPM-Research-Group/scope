import { useEffect, useMemo, useRef, useState } from 'react';
import { curveBasis, line } from 'd3';
import {
    edgePresence,
    indexModel,
    type LaidOutEdge,
    type LaidOutNode,
    type Layout,
    layoutSignature,
    layoutSkeleton,
    type ModelIndex,
    offsetPoints,
    type Point,
    selectArcs,
    type Skeleton,
} from '~/lib/explore/ocdfgLayout';
import type { OcDfgModel } from '~/types/streaming.types';

interface OcdfgViewProps {
    model: OcDfgModel | null | undefined;
    /** The skeleton to lay out: the union of all models the view may show. */
    skeleton: Skeleton;
    /** The reference model, for the difference overlay. */
    reference?: OcDfgModel | null;
    showDiff?: boolean;
    colorOf: (objectType: string) => string;
    width: number;
    height: number;
    /** The small view inside a pipeline node: no zoom, smaller legend. */
    compact?: boolean;
    /** Share of the arcs drawn, most frequent first. */
    pathShare: number;
    onPathShare?: (share: number) => void;
}

const TRANSITION = '450ms ease';
const LANE_GAP = 4;
const GHOST_MILLIS = 1500;
const MISSING = '#dc2626';
const EXTRA = '#f59e0b';

const curve = line<Point>()
    .x((p) => p.x)
    .y((p) => p.y)
    .curve(curveBasis);

/** Keeps the layout until the laid out structure changes. */
const useStableLayout = (skeleton: Skeleton, share: number, markers: boolean): { layout: Layout; shown: number } => {
    const arcs = selectArcs(skeleton, share);
    const signature = layoutSignature(skeleton, arcs, markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const layout = useMemo(() => layoutSkeleton(skeleton, arcs, markers), [signature]);
    return { layout, shown: arcs.length };
};

const selfLoopPath = (node: LaidOutNode, lane: number) => {
    const x = node.x + node.width / 2;
    const r = 9 + lane * LANE_GAP;
    return `M ${x} ${node.y - 6} C ${x + r * 2} ${node.y - r * 1.6}, ${x + r * 2} ${node.y + r * 1.6}, ${x} ${node.y + 6}`;
};

const edgePath = (edge: LaidOutEdge, layout: Layout) => {
    if (edge.source === edge.target) return selfLoopPath(layout.nodes[edge.source], edge.lane);
    const offset = (edge.lane - (edge.lanes - 1) / 2) * LANE_GAP;
    return curve(offsetPoints(edge.points, offset)) ?? '';
};

/** Edges that just left the model stay a moment as fading dashed ghosts. */
const useGhosts = (layout: Layout, index: ModelIndex) => {
    const previous = useRef<Set<string>>(new Set());
    const [ghosts, setGhosts] = useState<Record<string, number>>({});
    useEffect(() => {
        const present = new Set(
            Object.values(layout.edges)
                .filter((e) => edgePresence(e, index) != null)
                .map((e) => e.key)
        );
        const removed = [...previous.current].filter((k) => !present.has(k) && layout.edges[k]);
        previous.current = present;
        const now = Date.now();
        setGhosts((g) => {
            const next = Object.fromEntries(
                Object.entries(g).filter(([k, t]) => now - t < GHOST_MILLIS && !present.has(k))
            );
            for (const k of removed) next[k] = now;
            return next;
        });
    }, [layout, index]);
    useEffect(() => {
        if (Object.keys(ghosts).length === 0) return;
        const timer = setTimeout(() => setGhosts({}), GHOST_MILLIS);
        return () => clearTimeout(timer);
    }, [ghosts]);
    return ghosts;
};

/**
 * An object-centric directly-follows graph on a stable layout (see `ocdfgLayout`). Parts of the
 * skeleton that the model lacks are hidden (arcs) or faded (activities); arcs that appear fade in
 * and arcs that disappear linger as dashed ghosts, so changes between emissions are visible
 * without the graph moving.
 */
const OcdfgView = ({
    model,
    skeleton,
    reference,
    showDiff,
    colorOf,
    width,
    height,
    compact,
    pathShare,
    onPathShare,
}: OcdfgViewProps) => {
    const [markers, setMarkers] = useState(false);
    const { layout, shown } = useStableLayout(skeleton, pathShare, markers);
    const index = useMemo(() => indexModel(model), [model]);
    const referenceIndex = useMemo(() => (showDiff && reference ? indexModel(reference) : null), [showDiff, reference]);
    const ghosts = useGhosts(layout, index);
    const [focus, setFocus] = useState<string | null>(null);
    const [hidden, setHidden] = useState<Set<string>>(new Set());
    const [view, setView] = useState({ k: 1, x: 0, y: 0 });
    const drag = useRef<{ x: number; y: number } | null>(null);

    // The compact view keeps the whole height for the graph; its legend wraps below it.
    const legendHeight = compact ? 0 : 56;
    const area = { width: Math.max(0, width), height: Math.max(0, height - legendHeight) };
    const fit = Math.min(area.width / (layout.width || 1), area.height / (layout.height || 1), compact ? 1 : 1.4);
    const k = fit * view.k;
    const tx = (area.width - layout.width * k) / 2 + view.x;
    const ty = (area.height - layout.height * k) / 2 + view.y;

    const strokeWidth = (count: number) => 1 + (3 * Math.log1p(count)) / Math.log1p(skeleton.maxCount);
    const dimmed = (ot: string | undefined) => (focus && ot && ot !== focus ? 0.12 : 1);
    const edges = Object.values(layout.edges).filter((e) => !hidden.has(e.objectType));
    const markerTypes = skeleton.objectTypes;

    const activityState = (id: string) => {
        const name = id.slice(4);
        const counts = index.activities.get(name);
        const inReference = referenceIndex?.activities.has(name);
        return {
            counts,
            missing: !!referenceIndex && !counts && inReference,
            extra: !!referenceIndex && !!counts && !inReference,
        };
    };

    return (
        <div className="flex flex-col select-none" style={{ width, height: compact ? undefined : height }}>
            <svg
                width={area.width}
                height={area.height}
                className={compact ? '' : 'nodrag nowheel cursor-grab active:cursor-grabbing'}
                onWheel={
                    compact
                        ? undefined
                        : (e) =>
                              setView((v) => ({
                                  ...v,
                                  k: Math.min(8, Math.max(0.2, v.k * (e.deltaY < 0 ? 1.1 : 0.9))),
                              }))
                }
                onPointerDown={compact ? undefined : (e) => (drag.current = { x: e.clientX, y: e.clientY })}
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
                onPointerUp={() => (drag.current = null)}
                onPointerLeave={() => (drag.current = null)}
                onDoubleClick={compact ? undefined : () => setView({ k: 1, x: 0, y: 0 })}
            >
                <style>{`
                    @keyframes ocdfg-in { from { opacity: 0; } }
                    @keyframes ocdfg-out { to { opacity: 0; } }
                    .ocdfg-in { animation: ocdfg-in 600ms ease-out; }
                    .ocdfg-out { animation: ocdfg-out ${GHOST_MILLIS}ms ease-in forwards; }
                    .ocdfg-move { transition: transform ${TRANSITION}, opacity ${TRANSITION}; }
                    .ocdfg-path { transition: d ${TRANSITION}, opacity ${TRANSITION}; }
                `}</style>
                <defs>
                    {markerTypes.map((ot, i) => (
                        <marker
                            key={ot}
                            id={`ocdfg-arrow-${i}`}
                            viewBox="0 0 10 10"
                            refX="9"
                            refY="5"
                            markerWidth="5"
                            markerHeight="5"
                            orient="auto-start-reverse"
                        >
                            <path d="M 0 0 L 10 5 L 0 10 z" fill={colorOf(ot)} />
                        </marker>
                    ))}
                    <marker
                        id="ocdfg-arrow-missing"
                        viewBox="0 0 10 10"
                        refX="9"
                        refY="5"
                        markerWidth="5"
                        markerHeight="5"
                        orient="auto"
                    >
                        <path d="M 0 0 L 10 5 L 0 10 z" fill={MISSING} />
                    </marker>
                </defs>
                <g
                    transform={`translate(${tx},${ty}) scale(${k})`}
                    style={{ transition: drag.current ? undefined : `transform ${TRANSITION}` }}
                >
                    {edges.map((edge) => {
                        const count = edgePresence(edge, index);
                        const inReference = referenceIndex ? edgePresence(edge, referenceIndex) != null : null;
                        const d = edgePath(edge, layout);
                        const marker = `url(#ocdfg-arrow-${markerTypes.indexOf(edge.objectType)})`;
                        if (count == null) {
                            if (inReference) {
                                return (
                                    <path
                                        key={edge.key}
                                        d={d}
                                        className="ocdfg-path"
                                        fill="none"
                                        stroke={MISSING}
                                        strokeWidth={1.5}
                                        strokeDasharray="4 3"
                                        markerEnd="url(#ocdfg-arrow-missing)"
                                        opacity={dimmed(edge.objectType)}
                                    >
                                        <title>
                                            Missing (in the reference): {edge.key.split('|').slice(1).join(' → ')}
                                        </title>
                                    </path>
                                );
                            }
                            if (ghosts[edge.key]) {
                                return (
                                    <path
                                        key={`ghost-${edge.key}`}
                                        d={d}
                                        className="ocdfg-out"
                                        fill="none"
                                        stroke={colorOf(edge.objectType)}
                                        strokeWidth={1.5}
                                        strokeDasharray="3 3"
                                    />
                                );
                            }
                            return null;
                        }
                        const width = edge.kind === 'arc' ? strokeWidth(count) : 1.2;
                        return (
                            <g
                                key={edge.key}
                                className="ocdfg-in"
                                opacity={dimmed(edge.objectType)}
                                style={{ transition: `opacity ${TRANSITION}` }}
                            >
                                {inReference === false && (
                                    <path
                                        d={d}
                                        className="ocdfg-path"
                                        fill="none"
                                        stroke={EXTRA}
                                        strokeWidth={width + 5}
                                        opacity={0.45}
                                    />
                                )}
                                <path
                                    d={d}
                                    className="ocdfg-path"
                                    fill="none"
                                    stroke={colorOf(edge.objectType)}
                                    strokeWidth={width}
                                    strokeDasharray={edge.kind === 'arc' ? undefined : '2 2'}
                                    markerEnd={marker}
                                    opacity={0.85}
                                >
                                    <title>
                                        {edge.kind === 'arc'
                                            ? `${edge.objectType}: ${edge.key.split('|').slice(2).join(' → ')} (${count})`
                                            : `${edge.objectType}: ${edge.kind}`}
                                        {inReference === false ? ' — not in the reference' : ''}
                                    </title>
                                </path>
                            </g>
                        );
                    })}
                    {Object.values(layout.nodes).map((node) => {
                        if (node.objectType && hidden.has(node.objectType)) return null;
                        const transform = `translate(${node.x - node.width / 2}px, ${node.y - node.height / 2}px)`;
                        if (node.kind !== 'activity') {
                            const color = colorOf(node.objectType!);
                            const isStart = node.kind === 'start';
                            return (
                                <g
                                    key={node.id}
                                    className="ocdfg-move"
                                    style={{ transform, opacity: dimmed(node.objectType) }}
                                >
                                    <rect
                                        width={node.width}
                                        height={node.height}
                                        rx={node.height / 2}
                                        fill={isStart ? color : 'white'}
                                        stroke={color}
                                        strokeWidth={1.5}
                                    />
                                    <text
                                        x={node.width / 2}
                                        y={node.height / 2 + 3.5}
                                        textAnchor="middle"
                                        fontSize={10}
                                        fontWeight={600}
                                        fill={isStart ? 'white' : color}
                                    >
                                        {isStart ? '▶ ' : '■ '}
                                        {node.label}
                                    </text>
                                </g>
                            );
                        }
                        const { counts, missing, extra } = activityState(node.id);
                        const types = Object.keys(counts ?? {}).filter((ot) => !hidden.has(ot));
                        const present = types.length > 0;
                        const count = Math.max(0, ...types.map((ot) => counts![ot]));
                        const focused = !focus || types.includes(focus);
                        return (
                            <g
                                key={node.id}
                                className="ocdfg-move"
                                style={{ transform, opacity: present ? (focused ? 1 : 0.25) : missing ? 0.9 : 0.3 }}
                            >
                                <title>
                                    {node.label}
                                    {types.map((ot) => `\n${ot}: ${counts![ot]}`).join('')}
                                    {missing ? '\nmissing (in the reference)' : extra ? '\nnot in the reference' : ''}
                                </title>
                                <rect
                                    width={node.width}
                                    height={node.height}
                                    rx={5}
                                    fill={present ? 'white' : '#f8fafc'}
                                    stroke={missing ? MISSING : extra ? EXTRA : '#94a3b8'}
                                    strokeWidth={missing || extra ? 1.8 : 1}
                                    strokeDasharray={present ? undefined : '3 2'}
                                />
                                {/* Without start and end nodes: ▶ for the object types starting here, ■ for those ending here. */}
                                {!markers &&
                                    skeleton.objectTypes
                                        .filter((ot) => !hidden.has(ot) && index.starts.has(`${ot}|${node.label}`))
                                        .map((ot, i) => (
                                            <path
                                                key={`s-${ot}`}
                                                d={`M ${3 + i * 7} -7.5 l 5 3 l -5 3 z`}
                                                fill={colorOf(ot)}
                                            >
                                                <title>start of {ot}</title>
                                            </path>
                                        ))}
                                {!markers &&
                                    skeleton.objectTypes
                                        .filter((ot) => !hidden.has(ot) && index.ends.has(`${ot}|${node.label}`))
                                        .map((ot, i) => (
                                            <rect
                                                key={`e-${ot}`}
                                                x={node.width - 8 - i * 7}
                                                y={-7}
                                                width={5}
                                                height={5}
                                                fill={colorOf(ot)}
                                            >
                                                <title>end of {ot}</title>
                                            </rect>
                                        ))}
                                {/* One stripe per object type the activity involves. */}
                                {types.map((ot, i) => (
                                    <rect
                                        key={ot}
                                        x={4 + (i * (node.width - 8)) / types.length}
                                        y={node.height - 4}
                                        width={(node.width - 8) / types.length}
                                        height={2.5}
                                        fill={colorOf(ot)}
                                    />
                                ))}
                                <text x={node.width / 2} y={13} textAnchor="middle" fontSize={10} fill="#1e293b">
                                    {node.label}
                                </text>
                                <text x={node.width / 2} y={23} textAnchor="middle" fontSize={8} fill="#64748b">
                                    {present ? count.toLocaleString() : '–'}
                                </text>
                            </g>
                        );
                    })}
                </g>
            </svg>
            <div
                className={`flex items-center gap-2 text-slate-500 ${compact ? 'pt-1 text-[9px]' : 'px-3 pt-1.5 border-t bg-white text-[11px]'}`}
                title="Draw only the most frequent arcs (by their highest count in this run)"
            >
                <span className="font-semibold">Paths</span>
                <input
                    type="range"
                    className="nodrag flex-1 h-1 accent-slate-500 cursor-pointer"
                    min={5}
                    max={100}
                    step={5}
                    value={Math.round(pathShare * 100)}
                    onChange={(e) => onPathShare?.(Number(e.target.value) / 100)}
                />
                <span className="font-mono w-24 text-right">
                    {Math.round(pathShare * 100)}% · {shown}/{skeleton.arcs.length}
                </span>
                {!compact && (
                    <label
                        className="nodrag flex items-center gap-1 cursor-pointer"
                        title="Separate start and end nodes per object type instead of ▶/■ badges"
                    >
                        <input type="checkbox" checked={markers} onChange={(e) => setMarkers(e.target.checked)} />
                        Start/end nodes
                    </label>
                )}
            </div>
            <div
                className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 ${compact ? 'pt-0.5' : 'px-3 pb-1 bg-white'}`}
            >
                {skeleton.objectTypes.map((ot) => (
                    <button
                        key={ot}
                        className={`nodrag flex items-center gap-1 ${compact ? 'text-[8px]' : 'text-[11px]'} ${hidden.has(ot) ? 'opacity-35 line-through' : ''}`}
                        onMouseEnter={() => setFocus(ot)}
                        onMouseLeave={() => setFocus(null)}
                        onClick={() =>
                            setHidden((h) => {
                                const next = new Set(h);
                                if (next.has(ot)) next.delete(ot);
                                else next.add(ot);
                                return next;
                            })
                        }
                        title="Hover to highlight, click to hide"
                    >
                        <span className="inline-block w-2 h-2 rounded-full" style={{ background: colorOf(ot) }} />
                        <span className="text-slate-600">{ot}</span>
                    </button>
                ))}
                {showDiff && reference && !compact && (
                    <span className="ml-auto flex items-center gap-2 text-[10px] text-slate-500">
                        <span className="flex items-center gap-1">
                            <span
                                className="inline-block w-4 border-t-2 border-dashed"
                                style={{ borderColor: MISSING }}
                            />{' '}
                            missing
                        </span>
                        <span className="flex items-center gap-1">
                            <span
                                className="inline-block w-4 h-1.5 rounded"
                                style={{ background: EXTRA, opacity: 0.6 }}
                            />{' '}
                            extra
                        </span>
                    </span>
                )}
            </div>
        </div>
    );
};

export default OcdfgView;
