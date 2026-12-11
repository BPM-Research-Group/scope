# Online footprint-based conformance checking with bounded buffers

> Draft, not posted yet. Target repo: BPM-Research-Group/scope, branch `explore/onlineOCPTconf`. Depends on the issue *Buffer-based streaming framework in SCOPE* (components, heuristics, evaluation tooling).

## Goal

Footprint-based conformance checking for object-centric process trees (van Detten et al., BPM 2026), computed **online** on an object-centric event stream with **strictly bounded memory** in the buffer-based framework. The model footprint of a reference OCPT is fixed; the log footprint is maintained from the stream; fitness and precision per category (control flow, multiplicity, identity) are available after every item, together with the events that witness each deviation.

Semantics follow rust4pm **after** BPM-Research-Group/rust4pm_BPM#1 (object-wise identity, support rule, `a = b` allowed, loop optionality, duplicate labels). SCOPE currently pins rust4pm at `fcbfdb4`; bump the pin once that PR is merged.

## Background: what the offline algorithm computes

Per category, log and model are compared as pattern sets `L` and `M`: fitness `= |L∩M| / |L|`, precision `= |L∩M| / |M|` (1 if the denominator is 0); the overall value is the mean over the three categories.

| Category | Patterns (log side, value 1 = present) | Online character |
|---|---|---|
| Control flow | `df(a,b,ot)`, `start(a,ot)`, `end(a,ot)` | `df`, `start` monotone; `end` changes with the current last activity |
| Multiplicity | `rel`, `con` (some `a`-event has >1 `ot`-objects), `def` (related, some `a`-event has no `ot`-object), `div` (some `ot`-object in >1 `a`-events), `opt` (related, some `ot`-object never in an `a`-event) | `rel`, `con`, `def` event-local; `div` needs per-object history; `opt` is a "never" pattern |
| Identity | `(ot1, ot2, a, b)`, value 1 = **not satisfied** | satisfied ⇔ supported (some `ot1` object occurs in an `a`- and a `b`-event) ∧ every `ot1` object occurs with one distinct `ot1∪ot2` set across its `a`/`b`-events; unsupported or violated ⇒ 1 |

For control flow and multiplicity only the present patterns matter (a pattern absent on both sides adds nothing to `|L|`, `|M|` or `|L∩M|`). For identity the absent patterns **do** count, over the universe of `(ot1 ≠ ot2, a, b)` with `a` and `b` related to both types in log or model.

## Design

### Overview

```mermaid
flowchart LR
  S[(stream)] --> OS

  subgraph ALG["Algorithm A_fp = components + emit"]
    direction TB
    OS["ObjectState (shared)<br/>B_obj: o → (ot, last a)<br/>heuristic: Lifecycle"]
    CF["ControlFlow<br/>B_df · B_start · B_end"]
    MU["Multiplicity<br/>B_mult · B_seen · B_cnt"]
    ID["Identity<br/>B_idobj · B_ident"]
    OS -- "FirstSeen / Step / Evicted" --> CF
    OS -- facts --> MU
    OS -- facts --> ID
    MU -- "Seen(o, a) new / repeat" --> ID
    EM["emit: compare with F_M"]
    CF -.-> EM
    MU -.-> EM
    ID -.-> EM
  end

  REF[["reference OCPT → F_M<br/>(rust4pm, computed once)"]] --> EM
  EM --> OUT["fitness / precision per category<br/>+ deviating patterns with witnesses"]
```

The model footprint `F_M` is computed once with `OCLanguageAbstraction::create_from_oc_process_tree` and stored as plain sets. Its size depends only on the model, so it is part of the algorithm's parameters, not a buffer.

### Components and buffers

All keys and values are small; witness = position and event id of the item that last set the pattern.

| Component | Buffer | Key → value | Default heuristic | `holds_model` |
|---|---|---|---|---|
| ObjectState (shared, from the framework issue) | `B_obj` | `o → (ot, last a)` | Lifecycle | no |
| ControlFlow | `B_df` | `(a, b, ot) → (count, witness)` | LRU | yes |
| | `B_start` | `(ot, a) → (count, witness)` | LRU | yes |
| | `B_end` | `(ot, a) → #buffered objects currently ending with a` (as in A_df) | LRU | yes |
| | `B_endc` | `(ot, a) → #evicted objects that ended with a` (committed view) | LFU | yes |
| Multiplicity | `B_mult` | `(a, ot) → {rel, con, defRaw} + witnesses` | LRU | yes |
| | `B_seen` | `(o, a) → #a-events of o` (coupled removal with `B_obj`) | LRU | no |
| | `B_cnt` | `ot → #objects`, `(a, ot) → #objects with a` (prefix view); committed counterparts | LFU | yes |
| Identity | `B_idobj` | `(o, ot2) → classes: act → first hash, multi ⊆ acts` (coupled removal with `B_obj`) | LRU | no |
| | `B_ident` | `(ot1, ot2, a, b) → {supported, violated} + witnesses` | LRU | yes |

The vocabulary (activities and object types seen) is part of the keys above; a strictly bounded `B_vocab` with coupled removal is an open question of the framework issue.

### Update per event `e_i = (a, O)`

```
facts from ObjectState: for o ∈ O of type ot
    FirstSeen(o, ot, a)  or  Step(o, ot, prev, a);  evictions → Evicted(o, ot, last)

ControlFlow
    FirstSeen → inc B_start[(ot, a)], inc B_end[(ot, a)]
    Step      → inc B_df[(prev, a, ot)], dec B_end[(ot, prev)], inc B_end[(ot, a)]
    Evicted   → dec B_end[(ot, last)], inc B_endc[(ot, last)]          (committed end)

Multiplicity (event-local)
    for ot ∈ types(O): rel(a, ot); con if |O↾ot| > 1
    for ot ∈ vocabulary types with |O↾ot| = 0: defRaw(a, ot)          (def = defRaw ∧ rel)
    for o ∈ O: n ← B_seen[(o, a)]; if n ≥ 1: div(a, ot); inc B_seen[(o, a)]
               if n = 0: inc B_cnt[(a, ot)]  → emits Seen(o, a)
    FirstSeen → inc B_cnt[ot]
    opt(a, ot) ⇔ rel(a, ot) ∧ B_cnt[ot] > B_cnt[(a, ot)]               (prefix view)

Identity (object-wise, h = commutative set hash, h(∅) = 0)
    for o ∈ O of type ot1, for ot2 ∈ vocabulary types ∖ {ot1}:
        x ← h(O↾ot1) + h(O↾ot2)
        classes ← B_idobj[(o, ot2)]
        for every activity b ∈ classes (incl. a itself):
            mark B_ident[(ot1, ot2, a, b)] and [(ot1, ot2, b, a)] supported
        if a ∈ classes with hash x' ≠ x: a becomes multi → violate (a, b), (b, a) for all b ∈ classes
        else: violate (a, b), (b, a) for all b ∈ classes whose hash ≠ x or b ∈ multi
        store a → x in classes (ins into B_idobj)
```

**Representative lemma.** Within one `ot1` object and partner type `ot2`, a pair `(a, b)` is violated iff the hashes stored for `a` and `b` differ or one of them is `multi`. So one hash per activity (plus the `multi` set) suffices, and no event lists are kept. Cost per event: `O(|O| · |Ω| · |Σ|)` (bitsets: `|Σ|/64` words), independent of the stream length.

Support is set as soon as one `ot1` object has occurred in both activities, so `B_ident` only ever holds pairs that some object co-observed. Violation and support are monotone; forgetting is only through eviction.

### `emit`

`emit` reads the buffers and compares with `F_M`. Cost `O(Σ capacities + |F_M| + |U_ident|)`.

- Control flow: `L = dom(B_df) ∪ dom(B_start) ∪ {end patterns}`. The **prefix view** takes ends from `B_end` (provisional ends of running objects, equals offline on `S≤i`). The **committed view** takes ends from `B_endc` only (running objects are not deviations yet).
- Multiplicity: from `B_mult`, `B_seen`-derived `div` flags, and `B_cnt` (prefix or committed `opt`).
- Identity: universe `U` = `(ot1 ≠ ot2, a, b)` with `a, b` related to both types in log (`B_mult.rel`) or model. Log value is 1 unless `B_ident` marks the pattern supported and not violated. Unsupported patterns are reported (as `log::info` in rust4pm) and listed in the output.
- Fitness/precision per category as in rust4pm; plus the lists `L∖M` (log behaviour the model does not allow, the fitness deviations) and `M∖L` (model behaviour not observed), each with witnesses.

Incremental counters for `|L|`, `|M|`, `|L∩M|` (updated from buffer records) are an optimisation if scores are needed after every item; recomputation in `emit` is the reference behaviour.

### Exactness and bounded memory

- **Exactness (unbounded run).** With all capacities `None`, `emit(σ_i)` equals `compute_footprint_conformance(S≤i, OCPT)` for every `i`, up to hash collisions. This is the main correctness test (offline on the prefix as reference).
- **Bounded run.** Memory = sum of capacities. Errors only come from evictions, and each has a known direction:

| Eviction from | Effect | Direction (log side) |
|---|---|---|
| `B_obj` (premature: object returns) | missed `df`, spurious `start`, stale `end`, `opt`/counts off, missed `div`, missed identity violation or support | per pattern as in PLAN.md §3.3 |
| `B_seen`, `B_idobj` | missed `div`, missed violation/support for that object | FN for `div` and violations; identity support FN ⇒ pattern counted **not** fulfilled |
| `B_df`, `B_start`, `B_mult`, `B_end*` | pattern forgotten | FN (a sliding-window footprint under LRU) |
| `B_ident` | pattern back to "unknown" ⇒ not fulfilled | conservative: never turns a violation into a pass, since support and violation are stored in the same entry |

Keeping support and violation in one entry is deliberate: evicting the entry falls back to "not supported", which matches the agreed conformance stance (no evidence ⇒ not fulfilled).

### Heuristics to compare

- `B_obj`: LRU vs Lifecycle (issue #3) vs oracle (Belady, evaluation only).
- Pattern buffers: LRU (= recency window, useful for drift), LFU (keeps frequent behaviour), and a **model-aware** heuristic that prefers evicting patterns in `L∩M` or in `L∖M`. Both choices bias fitness in opposite directions, which the evaluation should quantify rather than assume.

## Frontend

A *Streaming conformance* node on the explore canvas: inputs = event stream node + OCPT asset (or the live output of an online OCPT miner, for self-conformance/drift). Shows:

- fitness/precision per category over time (prefix and committed view);
- the current deviating patterns (`L∖M`, `M∖L`) with witness events, clickable;
- buffer fill and premature evictions (from the framework's monitors);
- configuration per buffer via the framework's config panel; compare mode for several configurations.

## Evaluation plan

Using the framework's evaluation tooling (checkpoints, reference runs, sweeps, Parquet output):

1. **Exactness**: unbounded run vs offline footprint on prefixes, on the logs of the footprint paper.
2. **Memory vs error**: sweep `B_obj` capacity × {LRU, Lifecycle, oracle}; per category the absolute score difference to the unbounded run over time, pattern-level FP/FN, premature-eviction share.
3. **Pattern buffer capacity**: sweep capacities below the size of the unbounded footprint; compare LRU, LFU, model-aware.
4. **Views**: prefix vs committed (`end`, `opt`): how many deviations at a checkpoint are only running objects.
5. **Drift case study**: concatenated logs with a known change; LRU on pattern buffers as windowed footprint; time to detection.
6. **Comparison to repeated offline checking** (rust4pm on the prefix every k events): runtime and memory.

## Tasks

| # | Task | Done when |
|---|---|---|
| 1 | Bump rust4pm after BPM-Research-Group/rust4pm_BPM#1; `F_M` from an OCPT asset | footprint offline numbers in SCOPE match the HANDOVER acceptance tests |
| 2 | ControlFlow component (prefix + committed end) | unbounded run = offline control-flow patterns on prefixes |
| 3 | Multiplicity component (`rel`, `con`, `def`, `div`, `opt`) | same for multiplicity |
| 4 | Identity component (object-wise classes, support, `a = b`) | same for identity, incl. the HANDOVER cases H4–H8, H14, H15 |
| 5 | `emit`: scores, deviation lists, witnesses | `emit` at the end of the stream = `compute_footprint_conformance` |
| 6 | Bounded runs: buffer configs, model-aware heuristic | sweeps run via `stream_eval` |
| 7 | Frontend node | demo on the order-management log |
| 8 | Evaluation 1–6 | results table + plots for the paper |

## Open questions

- Should the committed view (only completed lifecycles) be the default for monitoring, and the prefix view for correctness tests?
- Identity universe online: patterns enter `U` when `rel` flips in the log. Should patterns of activities that were evicted from the vocabulary leave `U` again?
- A three-valued log footprint (satisfied / violated / unsupported) would separate "no evidence yet" from "violated". Raise with N. van Detten before fixing the online semantics?
- Noise: one noisy event flips a binary pattern. Support thresholds per pattern (counts in the buffers are already there) as an option?

## References

- van Detten et al., *Footprint-Based Conformance Checking for Object-Centric Process Trees*, BPM 2026; rust4pm `conformance/object_centric/footprint_based_ocpt.rs`
- BPM-Research-Group/rust4pm_BPM#1 (semantics fixes), `research/footprint_issues/HANDOVER.md`
- Mühlmeyer et al., *Discovering Object-Centric Process Trees from Event Streams*, BPMW 2026
- sebmne/ocelescope-module-streaming, issue #3 and `paper/framework.tex`
- Burattin et al., *Online Conformance Checking Using Behavioural Patterns*, BPM 2018 (pattern-based online conformance for case-centric streams)
- `research/online_footprint/PLAN.md` (earlier unbounded-buffer sketch: representative lemma, one-sided errors, prefix vs committed view)
