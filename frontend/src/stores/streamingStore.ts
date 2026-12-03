import { create } from 'zustand';
import { streamingSessionUrl } from '~/services/api';
import type {
    BufferStatus,
    EmittedModel,
    Memory,
    RunInfo,
    RunUpdate,
    SessionCommand,
    SessionMessage,
    SessionRequest,
} from '~/types/streaming.types';

/**
 * Live state of streaming replays. Unlike node data it is not saved with pipelines: it holds the
 * replay sessions (keyed by the Event Stream node) and, per run (keyed by the Online Miner node),
 * the latest update and a bounded history of emitted models for scrubbing.
 */

export type SessionStatus = 'connecting' | 'running' | 'paused' | 'finished' | 'stopped' | 'error';

export interface SessionState {
    status: SessionStatus;
    total: number;
    position: number;
    time: string | null;
    firstTime: string | null;
    lastTime: string | null;
    runIds: string[];
    error?: string;
}

export interface RunSnapshot {
    position: number;
    time: string | null;
    models: EmittedModel[];
    referenceModels: EmittedModel[] | null;
    agrees: boolean | null;
    memory: Memory;
    buffers: BufferStatus[];
    stepMillis: number;
}

export interface RunState {
    sessionId: string;
    info: RunInfo;
    latest: RunSnapshot | null;
    history: RunSnapshot[];
    isLast: boolean;
}

/** Emissions kept per run; when full, every second older one is dropped. */
export const MAX_HISTORY = 300;

interface StreamingStore {
    sessions: Record<string, SessionState>;
    runs: Record<string, RunState>;
    startSession: (sessionId: string, fileId: string, request: SessionRequest) => void;
    sendCommand: (sessionId: string, command: SessionCommand) => void;
    closeSession: (sessionId: string) => void;
}

const sockets = new Map<string, WebSocket>();

const snapshot = (update: RunUpdate): RunSnapshot => ({
    position: update.position,
    time: update.time,
    models: update.models,
    referenceModels: update.reference_models,
    agrees: update.agrees,
    memory: update.memory,
    buffers: update.buffers,
    stepMillis: update.step_millis,
});

const appendHistory = (history: RunSnapshot[], next: RunSnapshot): RunSnapshot[] => {
    const last = history[history.length - 1];
    // The final update repeats the last emission if nothing happened since.
    const base = last && last.position === next.position ? history.slice(0, -1) : history;
    const thinned = base.length >= MAX_HISTORY ? base.filter((_, i) => i % 2 === 1) : base;
    return [...thinned, next];
};

export const useStreamingStore = create<StreamingStore>((set, get) => {
    const patchSession = (sessionId: string, patch: Partial<SessionState>) =>
        set((s) => ({
            sessions: s.sessions[sessionId]
                ? { ...s.sessions, [sessionId]: { ...s.sessions[sessionId], ...patch } }
                : s.sessions,
        }));

    const handle = (sessionId: string, message: SessionMessage) => {
        switch (message.type) {
            case 'started':
                set((s) => {
                    const runs = { ...s.runs };
                    for (const info of message.runs) {
                        runs[info.id] = { sessionId, info, latest: null, history: [], isLast: false };
                    }
                    return {
                        runs,
                        sessions: {
                            ...s.sessions,
                            [sessionId]: {
                                ...s.sessions[sessionId],
                                status: 'running',
                                total: message.total,
                                firstTime: message.first_time,
                                lastTime: message.last_time,
                                runIds: message.runs.map((r) => r.id),
                            },
                        },
                    };
                });
                break;
            case 'update':
                set((s) => {
                    const run = s.runs[message.run_id];
                    if (!run) return s;
                    const next = snapshot(message);
                    const session = s.sessions[sessionId];
                    return {
                        runs: {
                            ...s.runs,
                            [message.run_id]: {
                                ...run,
                                latest: next,
                                history: appendHistory(run.history, next),
                                isLast: message.is_last,
                            },
                        },
                        sessions:
                            session && message.position >= session.position
                                ? {
                                      ...s.sessions,
                                      [sessionId]: { ...session, position: message.position, time: message.time },
                                  }
                                : s.sessions,
                    };
                });
                break;
            case 'paused':
                patchSession(sessionId, { status: 'paused' });
                break;
            case 'resumed':
                patchSession(sessionId, { status: 'running' });
                break;
            case 'finished':
                patchSession(sessionId, {
                    status: message.stopped ? 'stopped' : 'finished',
                    position: message.position,
                });
                break;
            case 'error':
                patchSession(sessionId, { status: 'error', error: message.message });
                break;
        }
    };

    return {
        sessions: {},
        runs: {},

        startSession: (sessionId, fileId, request) => {
            get().closeSession(sessionId);
            set((s) => ({
                sessions: {
                    ...s.sessions,
                    [sessionId]: {
                        status: 'connecting',
                        total: 0,
                        position: 0,
                        time: null,
                        firstTime: null,
                        lastTime: null,
                        runIds: request.runs.map((r) => r.id),
                    },
                },
            }));
            const socket = new WebSocket(streamingSessionUrl(fileId));
            sockets.set(sessionId, socket);
            socket.onopen = () => socket.send(JSON.stringify(request));
            socket.onmessage = (event) => {
                try {
                    handle(sessionId, JSON.parse(event.data) as SessionMessage);
                } catch (e) {
                    console.error('Invalid streaming message', e);
                }
            };
            socket.onerror = () => patchSession(sessionId, { status: 'error', error: 'Connection failed' });
            socket.onclose = () => {
                if (sockets.get(sessionId) === socket) sockets.delete(sessionId);
                const status = get().sessions[sessionId]?.status;
                if (status === 'connecting' || status === 'running' || status === 'paused') {
                    patchSession(sessionId, { status: 'stopped' });
                }
            };
        },

        sendCommand: (sessionId, command) => {
            const socket = sockets.get(sessionId);
            if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(command));
        },

        closeSession: (sessionId) => {
            const socket = sockets.get(sessionId);
            if (socket) {
                sockets.delete(sessionId);
                socket.close();
            }
        },
    };
});

/** The model of a kind in a snapshot. */
export const modelOf = (models: EmittedModel[] | null | undefined, kind: string): unknown =>
    models?.find((m) => m.kind === kind)?.data;
