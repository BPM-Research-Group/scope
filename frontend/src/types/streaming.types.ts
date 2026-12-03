// Types of the /v1/streaming API (backend: core::streaming, handlers::streaming).

/** The kind of an emitted model: `ocdfg` = OCDirectlyFollowsGraph, `ocpt` = OcptFE. */
export type ModelKind = 'ocdfg' | 'ocpt';

export const modelKindLabels: Record<ModelKind, string> = {
    ocdfg: 'OC-DFG',
    ocpt: 'OCPT',
};

export interface EmittedModel {
    kind: ModelKind;
    data: unknown;
}

/** `models::dfg::OCDirectlyFollowsGraph` as serialized by the backend. */
export interface OcDfgModel {
    object_type_to_dfg: Record<
        string,
        {
            activities: Record<string, number>;
            directly_follows_relations: [[string, string], number][];
            start_activities: string[];
            end_activities: string[];
        }
    >;
}

export type Memory = { bounded: number } | 'unbounded';

export interface BufferStats {
    insertions: number;
    evictions: number;
    deletions: number;
    /** Evictions of keys inserted again later; null unless tracked. */
    premature: number | null;
    peak: number;
}

export interface BufferStatus {
    name: string;
    capacity: number | null;
    size: number;
    heuristic: string | null;
    stats: BufferStats;
    private: BufferStatus[];
}

// ── Catalog ────────────────────────────────────────────────────────────────────

export interface BufferInfo {
    name: string;
    description: string;
    key: string;
    value: string;
    default_capacity: number;
    holds_model: boolean;
    /** Whether the buffer supports the lifecycle heuristic. */
    lifecycle: boolean;
}

export interface AlgorithmInfo {
    key: string;
    label: string;
    description: string;
    models: ModelKind[];
    kind: 'buffered' | 'unbounded';
    default_params: unknown;
    buffers: BufferInfo[];
}

export interface HeuristicInfo {
    name: string;
    label: string;
    description: string;
    needs_lifecycle: boolean;
    default_params: unknown;
    private_buffers: [string, string][];
}

export interface StreamingCatalog {
    algorithms: AlgorithmInfo[];
    heuristics: HeuristicInfo[];
}

// ── Configuration ──────────────────────────────────────────────────────────────

export interface HeuristicConfig {
    name: string;
    params?: unknown;
}

export interface BufferConfig {
    capacity: number;
    heuristic: HeuristicConfig;
}

export interface RunConfig {
    algorithm: string;
    params?: unknown;
    buffers?: Record<string, BufferConfig>;
    unbounded?: boolean;
    track_premature?: boolean;
}

export interface ReplayOptions {
    /** Seconds for the whole log; 0 = as fast as possible. */
    duration_seconds: number;
    emit_interval_ms?: number;
}

export interface RunRequest {
    id: string;
    config: RunConfig;
    reference?: boolean;
}

export interface SessionRequest {
    runs: RunRequest[];
    replay: ReplayOptions;
}

export type SessionCommand = { command: 'pause' } | { command: 'resume' } | { command: 'stop' };

// ── Session messages ───────────────────────────────────────────────────────────

export interface RunInfo {
    id: string;
    algorithm: string;
    model_kinds: ModelKind[];
    reference: boolean;
}

export interface RunUpdate {
    run_id: string;
    position: number;
    time: string | null;
    models: EmittedModel[];
    reference_models: EmittedModel[] | null;
    agrees: boolean | null;
    memory: Memory;
    buffers: BufferStatus[];
    step_millis: number;
    is_last: boolean;
}

export type SessionMessage =
    | { type: 'started'; total: number; first_time: string | null; last_time: string | null; runs: RunInfo[] }
    | ({ type: 'update' } & RunUpdate)
    | { type: 'paused'; position: number }
    | { type: 'resumed' }
    | { type: 'finished'; position: number; stopped: boolean }
    | { type: 'error'; message: string };

export interface StreamInfo {
    first_event: string | null;
    last_event: string | null;
    event_count: number;
}

// ── Evaluation ─────────────────────────────────────────────────────────────────

export interface EvalOptions {
    every: number;
    reference: boolean;
    models: boolean;
}

export interface Checkpoint {
    position: number;
    step_nanos: number;
    memory: Memory;
    buffers: BufferStatus[];
    models: EmittedModel[] | null;
    reference_models: EmittedModel[] | null;
    agrees: boolean | null;
}

export interface EvalReport {
    config: RunConfig;
    options: EvalOptions;
    items: number;
    checkpoints: Checkpoint[];
}

export const memoryValue = (memory: Memory): number | null => (memory === 'unbounded' ? null : memory.bounded);
