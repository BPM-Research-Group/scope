# Streaming in the Explore pipeline: concept

Goal: in the low-code pipeline (Explore) one can (a) play with online miners on a replayed OCEL and
watch every emitted model evolve, and (b) run first evaluations of new streaming algorithms
(memory bounds, heuristics, loss against the unbounded reference), without writing scripts.

Backend (done): `/v1/streaming` with `GET catalog`, `GET info/{file}`, `WS ws/{file}`,
`POST eval`, `POST save_ocpt`. One replay engine feeds all runs of a session; each run emits
models tagged with a kind (`ocdfg` = `models::dfg::OCDirectlyFollowsGraph`, `ocpt` = `OcptFE`).

## Sidebar

A new group **Streaming** below *Miner*, holding every streaming node:

| Node | Category | Replaces |
|---|---|---|
| Event Stream | file (source) | Event Stream (moved from *File Input*) |
| Online Miner | miner | DF2 live (config part) |
| Live Model | miner | OCPT live, DF2 live (graph part) |
| Stream Evaluation | miner | – |

## Nodes

```
[Event Stream] ──▶ [Online Miner: df]   ──▶ [Live Model: OC-DFG]
       │                    └─────────────▶ [Stream Evaluation]
       └────────▶ [Online Miner: ocpt] ──▶ [Live Model: OCPT] ──(save)──▶ [OCPT File] ──▶ …
```

**Event Stream** — the session owner, as today. OCEL file, time range, replay duration
(seconds for the whole log, or "max speed"), play / pause / resume / stop, progress and current
event time. On play it collects the Online Miner nodes connected to it and opens one WebSocket
session with one run per miner, so all miners see the same stream in lockstep.

**Online Miner** — one node type for every registered algorithm, configured from the catalog:
- algorithm select (A_df, OCPT miner, and any algorithm registered later — no frontend change);
- parameters, rendered generically from the algorithm's `default_params` (booleans, numbers,
  optional nested objects such as the OCPT miner's heuristics);
- buffers table (buffer algorithms only): capacity, heuristic (lifecycle only where the buffer
  provides lifecycles), heuristic parameters; "unbounded" switch;
- "compare with unbounded reference" switch (sends `reference: true`).

While replaying it shows memory (bound and used), per-buffer fill bars with evictions and
premature evictions, step time, and an agreement badge when a reference runs.

**Live Model** — shows one emitted model of the upstream miner, chosen among the run's model
kinds (OC-DFG or OCPT). Live by default; a timeline slider scrubs through the recorded
emissions (each with position and event time) — this is the live replay of every intermediate
model. With a reference run it can show the reference model next to it, and for OC-DFGs
highlight arcs that are missing or extra. An OCPT snapshot can be saved as an OCPT file node
(as OCPT live does today), which plugs into the existing offline nodes (OCPN miner,
conformance, …).

**Stream Evaluation** — connected to an Online Miner (and through it to the Event Stream's
file). Runs `POST eval` as fast as possible with the miner's configuration and the unbounded
reference, checkpoints every *k* items. Shows over stream position: agreement with the
reference, memory, buffer fill and premature evictions, step time. A sweep mode varies one
buffer's capacity over a list (optionally for several heuristics) and plots the final loss
against memory. Export: the report JSON, and the run configuration for the `backend stream eval`
CLI, so evaluation scripts can take over.

## State

Node data keeps only configuration (it is saved with pipelines in localStorage). Live data goes
to a separate, non-persisted `streamingStore`: per session (Event Stream node) the status,
position, total and time; per run (Online Miner node) the latest update and a bounded history
of emissions (thinned when full) that Live Model nodes read and scrub through.

## Steps

1. API client, message types and `streamingStore`.
2. Streaming sidebar group; Event Stream node on the new session protocol.
3. Online Miner node (catalog-driven configuration, live buffer monitor).
4. Live Model node (OC-DFG and OCPT views, timeline, save OCPT).
5. Reference comparison in Live Model.
6. Stream Evaluation node (checkpoints, sweep, export).
7. Remove DF2 live / OCPT live; migrate saved pipelines that use them.
