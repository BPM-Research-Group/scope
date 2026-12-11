# Buffer-based streaming framework in SCOPE (composable components, easy evaluation)

> Draft, not posted yet. Target repo: BPM-Research-Group/scope, branch `explore/onlineOCPTconf`.

## Motivation

[sebmne/ocelescope-module-streaming](https://github.com/sebmne/ocelescope-module-streaming) defines a streaming framework for object-centric discovery with **strictly bounded memory** (design in [issue #3](https://github.com/sebmne/ocelescope-module-streaming/issues/3), formalisation in `paper/framework.tex`):

- every piece of state lives in a **buffer** `B = (c, H)` with a finite capacity `c` and an eviction **heuristic** `H`;
- `ins` into a full buffer evicts the key the heuristic selects and **returns the evicted entry** to the algorithm;
- a heuristic `H = (𝓑_H, h, u)` is an eviction function plus an update of its own bounded, private buffers (FIFO, LRU, LFU, LFU-DA, Random, Lifecycle);
- a **streaming algorithm** `A = (𝓑, upd, emit)` only writes via `ins`/`del` and handles evictions in `upd`;
- memory is the sum of all capacities, i.e. strict and known before the run.

The reference implementation is a Python Ocelescope module. SCOPE's backend is Rust (axum/tokio), and its streaming discovery is the non-buffer-based miner of Mühlmeyer et al. (BPMW 2026) in `backend/src/core/event_stream/miner.rs` (schedule-based eviction, `HeuristicsConfig`). This issue brings the framework to SCOPE so that

1. bounded algorithms (A_df, Liss et al.'s OC-DFG/TOTeM, a bounded OCPT miner, online conformance) run in SCOPE next to the **existing** miner;
2. algorithms are **composed from reusable components**: an algorithm only declares its components, the wiring between their buffers, and `emit`;
3. comparing configurations (capacity, heuristic, parameters) is trivial, both in the frontend and in evaluation scripts.

## Current state in SCOPE

| Part | Where | Notes |
|---|---|---|
| Replay of an OCEL as event stream | `core/event_stream/replayer.rs` | events only, sorted by time then id, paced to a total duration; fans out to several miners via `mpsc` |
| Online OCPT miner (SD) | `core/event_stream/miner.rs` | unbounded maps + scheduled evictions; emits DFG (100 ms) and OCPT (via `df2_miner`) |
| WebSocket API | `handlers/event_stream_mining.rs`, route `/v1/event_stream/ws/{file_id}` | client sends a list of miner configs, receives `StreamUpdate { target_node_id, dfg/ocpt, is_last }` |
| Frontend | `EventStreamNode.tsx`, `Df2StreamMinerNode.tsx`, `OcptStreamMinerNode.tsx` | explore canvas nodes; config per miner node |
| Evaluation | `core/event_stream/tests.rs` | compares online vs offline DF2 arcs at step sizes |

## Proposal

### 1. Architecture

```mermaid
flowchart LR
  subgraph SRC["Stream sources"]
    R["OCEL replay<br/>(time, id order; events, O2O)"]
    WS["live input (later)"]
  end
  SRC --> RUN

  subgraph RUN["Run (one per configuration)"]
    direction TB
    CLK["clock i"]
    subgraph ALG["Algorithm = components + wiring + emit"]
      C1["ObjectState<br/>B_obj"]
      C2["DirectlyFollows<br/>B_arc · B_start · B_end"]
      C3["Multiplicity<br/>B_rel · B_div"]
      C1 -- "facts: FirstSeen, Step(prev→a), Evicted(o)" --> C2
      C1 -- facts --> C3
      EM["emit()"]
      C2 -. read .-> EM
      C3 -. read .-> EM
    end
    HEU["heuristics (+ private buffers)"] <-. select / records .-> ALG
  end

  RUN -- records --> MON["monitors<br/>(premature evictions, fill, memory, timing)"]
  RUN -- "emit() at checkpoints" --> SINK["sinks: WebSocket · results table · saved model"]
  REF["reference run<br/>(unbounded / offline / oracle)"] -. lockstep .-> SINK
```

Module layout (Rust, no axum/tokio inside `core/streaming`, so it can later move to rust4pm):

```
backend/src/core/streaming/
  stream/       items (Event, O2OUpdate, AttributeUpdate), OCEL replay, well-formedness
  framework/    Buffer, Heuristic, Clock, Record, Component, Algorithm, Run, CoupledRemoval
  heuristics/   fifo, lru, lfu, lfu_da, random, lifecycle, oracle (evaluation only)
  components/   object_state, directly_follows, start_end, multiplicity, divergence_index, ...
  algorithms/   df (A_df), liss_ocdfg, liss_totem, sd_ocpt_bounded, sd_ocpt_legacy (adapter)
  eval/         config, sweep, monitors, metrics, sinks, reference runs
backend/src/bin/stream_eval.rs   CLI for evaluation scripts
```

### 2. Framework core (port of the Python module, issue #3 semantics)

- `Buffer<K, V>`: capacity `c ≥ 1` (or `None` **only** for the unbounded reference run), `ins(k, v) -> Option<(K, V)>`, `del(k)`, read-only view; every insert/evict/delete produces a `Record` that goes to the heuristic's update and to listeners (monitors).
- `Heuristic<K, V>`: `select(view, i) -> K`, `on_insert/on_evict/on_delete`, `private_buffers()`, `memory()`. Ties broken by a fixed key order (deterministic runs).
- **Shared heuristics**: issue #3 allows one heuristic (and its private buffers) to serve several buffers (e.g. Lifecycle for `B_obj` and `B_life`); the Python code currently creates one instance per buffer. We follow issue #3: the config names heuristic *instances*, buffers reference them.
- `memory()` of a run = sum of all capacities, reported before the run starts.
- Determinism: seeded RNG per run, fixed key order, fixed item order. Two runs with the same config and stream produce the same eviction sequence. **Golden traces** exported from the Python module (stream + config → eviction sequence + model) are used as cross-implementation tests.

### 3. Components: write `update` once, stitch them together

The main addition over the Python module. Most algorithms share sub-structures (the object buffer with last activity, start/end counting, divergence index). Today each algorithm re-implements them. Instead:

**Component** = owned buffers + `update(item, facts_in) -> facts_out` + `on_evict(buffer, k, v) -> facts_out` + read API for `emit`.

- **Facts** are small per-item messages derived by upstream components, e.g. `ObjectState` produces `FirstSeen(o, ot, a)`, `Step(o, ot, prev, a)`, `Evicted(o, ot, last)`. Downstream components consume facts instead of reading upstream buffers *during* the update. This removes order bugs ("read the last activity before overwriting it") and makes the data flow explicit.
- **Wiring** is declarative:
  - `requires`: component dependencies (topologically ordered per item);
  - `evictions`: which facts an eviction from a buffer produces and who subscribes (e.g. `ObjectState.B_obj` eviction → `StartEnd` commits an end activity, `Multiplicity` commits `opt`);
  - `coupled`: optional coupled removal (Liss et al.) between buffers by member function.
- An **algorithm** is then `components + wiring + emit`:

```rust
// sketch
Algorithm::builder("sd_ocpt_bounded")
    .component(ObjectState::new())                  // B_obj: o -> (ot, last act)
    .component(DirectlyFollows::new())               // B_arc, B_start, B_end
    .component(Multiplicity::new())                  // B_rel, B_con, B_def, B_div, B_opt
    .component(DivergenceIndex::new())               // B_div_idx: (a, ot, h(O|ot)) -> h(O)
    .couple(["obj", "div_idx"], by_object)           // optional
    .emit(|v| df2_miner::discover(v.dfg(), v.multiplicity()))
```

- Components get a **namespace** for their buffers (`df.arc`, `obj.obj`) so configs and monitors address them uniformly.
- A component may be shared by several consumers in one algorithm (one `ObjectState` feeds DF, multiplicity, identity and the footprint of the follow-up issue).

### 4. Keep the non-buffer-based miner

`IncrementalMiner` stays as is, behind the same run interface:

```rust
trait OnlineAlgorithm {
    type Model;
    fn update(&mut self, item: &StreamItem);
    fn emit(&self) -> Self::Model;
    fn memory(&self) -> Memory;          // Bounded(n) | Unbounded { current: usize }
    fn describe(&self) -> AlgorithmInfo;  // for the catalog
}
```

- Buffer-based algorithms implement it via the framework; `sd_ocpt_legacy` is a thin adapter around `MinerState::process_event` / `get_snapshot`, parameters = current `HeuristicsConfig`.
- The replay, WebSocket and evaluation code depend only on `OnlineAlgorithm`, so the legacy miner and bounded variants can be compared side by side on the same stream.
- `sd_ocpt_bounded` transfers the SD miner to buffers (Lifecycle heuristic as defined in issue #3), so the two can be compared directly.

### 5. Configuration: one format for frontend and scripts

A single serde type, also exported as JSON Schema (`schemars`) for frontend forms:

```jsonc
{
  "algorithm": "sd_ocpt_bounded",
  "params": {},
  "heuristics": { "life": { "name": "lifecycle", "params": { "t_int": 200, "t_max": 2000, "c_hist": 100 } } },
  "buffers": {
    "obj.obj":  { "capacity": 500,  "heuristic": "life" },
    "df.arc":   { "capacity": 1000, "heuristic": { "name": "lru" } }
  },
  "stream": { "events": true, "o2o_updates": false },
  "seed": 0
}
```

- `GET /v1/streaming/catalog`: algorithms (components, buffers with key/value descriptions, `holds_model`, default capacities, params schema), heuristics (params schema, private buffers), presets. Mirrors the Python `api/catalog.py`.
- Missing buffers fall back to defaults; unknown names are rejected (`InvalidConfig`).
- Each config has a stable **config hash** that is stored with every result row.

### 6. Evaluation support

Common practice in stream mining and caching that the framework should support out of the box:

| Technique | Source | How the framework supports it |
|---|---|---|
| **Prequential / checkpoint evaluation**: evaluate the current model at regular positions, optionally with a sliding window or fading factor | Gama, Sebastião, Rodrigues, *On evaluating stream learning algorithms*, Mach. Learn. 2013 | `Checkpoints` schedule (every k items, geometric, or at given positions); metrics are evaluated on `emit()` at each checkpoint; window/fading aggregation in the sink |
| **Unbounded reference run in lockstep** | framework paper (exactness: unbounded run = offline model) | each run can get a reference run (`capacity = None`) on the same stream; per-checkpoint model distance without needing the offline miner |
| **Offline reference on the prefix** | Liss et al. 2025 compare to offline discovery; SD paper | `Reference::OfflineOnPrefix(fn)`: e.g. rust4pm discovery / footprint on `S≤i` (expensive, sparse checkpoints) |
| **Premature evictions / miss ratio** | framework paper, Def. "Premature Eviction"; cache literature | `BufferMonitor` per buffer (insertions, evictions, deletions, premature, peak), already in the Python module |
| **Offline-optimal eviction (Belady's MIN)** as a lower bound | Belady 1966 | `oracle` heuristic (evaluation only): a first pass records future insertion positions per buffer and key; the oracle evicts the key reinserted furthest in the future. This shows how far a heuristic is from optimal |
| **Miss-ratio curves over all capacities in one pass** | Mattson et al. 1970 (stack algorithms); Waldspurger et al., *SHARDS*, FAST 2015 | for LRU on a buffer whose **key sequence does not depend on its own evictions** (e.g. `B_obj`), one pass gives premature-eviction counts for every capacity; SHARDS-style sampling for large logs. Model error still needs real runs |
| **Parameter sweeps / grid** | standard (MOA/River-style experiment runners) | `Sweep` = base config + overrides (`"buffers.obj.obj.capacity": [50, 100, 200]`, `"heuristics.life.name": ["lru", "lifecycle"]`) × logs × seeds, cartesian product |
| **Shared stream, many runs** | MOA "interleaved" evaluation | the stream is parsed once and fed to N runs in lockstep (in-process batch mode with rayon, or the existing `mpsc` fan-out in live mode) |
| **Memory and throughput** | Ceravolo et al., *Evaluation Goals for Online Process Mining*, TSC 2022 (accuracy + memory as joint goals) | reported per run: declared memory (sum of capacities), peak fill, items/s, emit time |
| **Reproducibility** | — | results are tidy long-format rows `(config_hash, log, seed, position, metric, value)` written to CSV/Parquet; the full config is stored next to the results |

CLI for scripts (Python/R just call the binary and read Parquet):

```bash
cargo run --release --bin stream_eval -- sweep --config sweep.json --logs logs/*.json --out results.parquet
cargo run --release --bin stream_eval -- run   --config run.json   --log order-management.json --checkpoints 1000
```

PyO3 bindings can follow later if needed; the CLI + config format already covers scripted sweeps.

### 7. Frontend

- **Config panel** generated from the catalog's JSON Schemas (like `ParamsFields.tsx` / `TopologyEditor.tsx` in the Python module): components and buffers as a small graph, capacity + heuristic per buffer, shared heuristic instances.
- **Compare mode**: several configurations on the same replay (the WebSocket already accepts a list of miner configs). Shows per run: model, memory, buffer fill over time, premature-eviction share, distance to the unbounded reference.
- **Sweep from the UI**: choose one config field and a list of values → creates N runs → small results table/chart.
- **Export/import config JSON**, so a configuration found in the UI can be put into a sweep script unchanged, and vice versa.
- Existing stream nodes keep working; a generic `StreamRunNode` (algorithm + config) is added next to them.

### 8. API

- `GET /v1/streaming/catalog`
- `GET /v1/streaming/ws/{file_id}` (generalises `/v1/event_stream/ws`): client sends `[{ id, config }]`, server streams `{ target_node_id, position, model, monitors, is_last }`. The old endpoint stays until the frontend has migrated.
- `POST /v1/streaming/save/{run_id}`: save the current model as a SCOPE asset.

## Plan

| # | Step | Done when |
|---|---|---|
| 1 | Stream items + OCEL replay (`events`, optional O2O), well-formedness check | replay order identical to `replayer.rs`; unit tests |
| 2 | `Buffer`, `Heuristic`, `Record`, `Clock`, FIFO/LRU/LFU/LFU-DA/Random/Lifecycle (shared instances, private buffers) | golden-trace tests against the Python module pass |
| 3 | `Component`, facts, wiring (`requires`, eviction subscriptions, coupled removal), `Algorithm` builder | A_df written as `ObjectState + DirectlyFollows` equals the monolithic A_df on the Python test streams |
| 4 | `OnlineAlgorithm` trait; adapter for the legacy SD miner; `sd_ocpt_bounded` from components | both run on the same replay; legacy output unchanged |
| 5 | Config + catalog + JSON Schemas; generalised WebSocket | frontend can start any registered algorithm |
| 6 | Evaluation: monitors, checkpoints, reference runs (unbounded, offline-on-prefix), oracle heuristic, sweeps, Parquet/CSV sink, `stream_eval` CLI | a sweep over `B_obj` capacity × {LRU, Lifecycle, oracle} on 3 logs runs with one command |
| 7 | Frontend: config panel, compare mode, sweep, export/import | demo on the order-management log |
| 8 | Liss et al. OC-DFG / TOTeM ports | parity with the Python module |

## Open questions

- Keep the framework in SCOPE or move `core/streaming` to rust4pm once stable? (It is written without web dependencies so it can move.)
- How to handle the vocabulary (activities, object types) strictly bounded: one shared `B_vocab` component with coupled removal of all keys that mention an evicted activity/type?
- Do facts need to be part of the formal framework (paper), or are they only an implementation pattern on top of `upd`?
- Live (non-replay) streams: which input format (OCEL 2.0 JSON lines over WebSocket/Kafka)?

## References

- Framework: sebmne/ocelescope-module-streaming, `paper/framework.tex`, issue #3
- Mühlmeyer et al., *Discovering Object-Centric Process Trees from Event Streams*, BPMW 2026
- Liss et al. (2025), object-centric streaming discovery with cache replacement policies (OC-DFG, TOTeM), as cited in the framework paper
- Gama, Sebastião, Rodrigues, *On evaluating stream learning algorithms*, Machine Learning 90 (2013), doi:10.1007/s10994-012-5320-9
- Ceravolo, Tavares, Barbon Junior, Damiani, *Evaluation Goals for Online Process Mining: A Concept Drift Perspective*, IEEE TSC 15(4), 2022
- Waldspurger et al., *Efficient MRC Construction with SHARDS*, USENIX FAST 2015
- Belady, *A study of replacement algorithms for a virtual-storage computer*, IBM Systems Journal, 1966
