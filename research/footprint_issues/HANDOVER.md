# Handover: fixes for the footprint conformance in rust4pm

**Target:** `BPM-Research-Group/rust4pm_BPM`, crate `process_mining`, at rev `fcbfdb4` (2026-09-12). Paths below are relative to `process_mining/src/`:

| Short name | File |
|---|---|
| `footprint` | `conformance/object_centric/footprint_based_ocpt.rs` |
| `abstraction` | `conformance/object_centric/object_centric_language_abstraction.rs` |
| `ocpt` | `core/process_models/object_centric/ocpt/object_centric_process_tree_struct.rs` |

**Background.** We compared the rust4pm footprint with the paper (van Detten et al., *Footprint-Based Conformance Checking for Object-Centric Process Trees*, BPM 2026) and with the Python implementation linked in that paper. rust4pm is the better of the two: it already avoids the Python bugs in tree directly-follows extraction, log divergence and Sync symmetry.

The remaining points below were decided by the paper's first author (J. N. van Detten). The full comparison with separating examples is in `REPORT.md`, next to this file.

**Acceptance tests.** `verify_handover.py` encodes each decision as expected pattern values and runs them against rust4pm through `rust_harness/`.

```bash
cd research/footprint_issues
(cd rust_harness && cargo build --release)
python3 verify_handover.py rust_harness/target/release/footprint_harness
```

Status on `fcbfdb4`: 3 of 15 pass. The examples are repeated inline below, so they can be ported to Rust unit tests.

## Overview

| # | Topic | Decision | Change needed | Test | Status at fcbfdb4 |
|---|---|---|---|---|---|
| 1 | Tree `con` | paper rule: a leaf allows it | **code** | H1 | ❌ |
| 2 | Tree `def` | paper rule: a leaf allows it | **code** | H2 | ❌ |
| 3 | Pattern universe | set of activities, no double counting | **code** | H3 | ❌ |
| 4 | Identity check | keep **object-wise** check | comment | H4 | ✅ |
| 5 | Empty implying set | does not count as a set | comment | H5 | ✅ |
| 5a | Unsupported implication | counts as violation (support rule) | **code** + comment | H6, H14, H15 | ❌ |
| 6 | Identity a = b | **allowed** | **code** + comment | H7 | ❌ |
| 7 | Pair never occurs in the log | counts as violation | comment | H8 | ✅ |
| 8 | Loop optionality | redo parts optional, body not | **code** | H9–H11 | ❌ |
| 9 | Duplicate activity labels | stick to paper: union over leaves | **code** (found while testing) | H12, H13 | ❌ |

Notation for the examples:
- Trees use → (sequence), × (choice), ∧ (concurrency) and ↺(body, redo…) (loop).
- A leaf is written `a[rel …; con …; def …; div …]`.
- Logs are lists of events `activity{objects}`; the object type is the prefix of the object id (`o1` has type `o`).
- For identity patterns, `implies(a,b : o⇒i)` = 1 means not satisfied (log) or not enforced (tree), which is rust4pm's convention.

---

## 1. Tree convergence: drop the competitor check

**Decision:** follow the paper. `rel_{a,ot>1}` is 1 on the tree side iff some leaf labelled `a` has `ot ∈ con`.

**Current behaviour:** `ocpt::compute_conv` (l. 1052) keeps a leaf-convergent type only if it is also deficient or divergent, or if it passes `check_conv_subroutine_for_competitor` (l. 1129, 1329, leaf variant l. 1422/1446) against every other related type.

**Change:** set the tree's convergent map to the union of the leaf convergence (`compute_leaf_conv`, l. 983). Remove the competitor logic, or keep it unused behind a clearly named function.

**Test H1:** tree `→( a[rel o,i; con i], b[rel o] )`, log `a{o1,i1,i2}, b{o1}`. Expect tree `con(a,i)` = 1. Currently 0.

## 2. Tree deficiency: drop the competitor check

**Decision:** as in §1. `rel_{a,ot<1}` is 1 on the tree side iff some leaf `a` has `ot ∈ def`.

**Current behaviour:** `ocpt::compute_def` (l. 1193) with `check_def_subroutine_for_competitor` (l. 1270, 1353, 1434).

**Change:** use the union of `compute_leaf_def` (l. 1014).

**Test H2:** tree `→( a[rel o,i; def i], b[rel o] )`, log `a{o1,i1}, a{o2}, b{o1}, b{o2}`. Expect tree `def(a,i)` = 1. Currently 0.

## 3. Pattern universe: no double counting

**Decision:** the multiplicity and identity patterns range over the **set** Σ_log ∪ Σ_tree. The paper's count is 5·|Σ|·|Ω| for multiplicity.

**Current behaviour:** `footprint::build_pattern_universe` (l. 171–174) concatenates `log_rel.keys()` and `model_rel.keys()` into `total_activities`. The code comment there admits this mirrors Python. Activities that occur in both log and tree are counted twice, in `build_multiplicity_patterns` (l. 250) and in `build_identity_patterns`.

**Change:** use the sorted, deduplicated `alphabet`, which is already computed in the same function, for multiplicity and identity. Delete `total_activities` and the comment.

**Test H3:** tree `a[rel o]`, log `a{o1}, x{o1}`. Expect multiplicity fitness 0.5 (currently 0.667) and precision 1.0. Control flow is unchanged: fitness 0.333, precision 0.5.

## 4. Identity check is object-wise: keep it, document it

**Decision:** both definitions appear in the literature. Keep the **object-wise** check, and say so in a comment.
- Set-wise (paper Def. 4): equal ot-sets imply equal ot′-sets.
- Object-wise (current code): every ot-object always occurs with the same (ot ∪ ot′)-set.

**Location:** `abstraction::check_implication` (l. 916), and the doc comment of `compute_log_identity_evaluation` (l. 806).

**Suggested comment:**

```rust
/// Identity implication `ot1 ⇒ ot2` across activities `a, b` is checked object-wise:
/// it holds iff every object of type `ot1` occurs, over all events of `a` and `b`, together
/// with exactly one distinct set of `ot1 ∪ ot2` objects. This is stricter than the
/// set-wise reading (equal `ot1`-sets imply equal `ot2`-sets, BPM 2026 Def. 4), which also
/// appears in the literature. The object-wise reading is the intended one here.
```

**Test H4** (guards the decision): tree `id(o⇒i, →( a[rel o,i], b[rel o,i; con o] ))`, log `a{o1,i1}, b{o1,o2,i2}`. Expect log `implies(a,b : o⇒i)` = 1 (violated, object-wise). Passes today; set-wise would give 0.

## 5. Empty implying set does not count

**Decision:** an event with no object of the implying type `ot1` is not a valid set for `ot1`. It neither satisfies nor violates the implication.

**Current behaviour:** already the case. `collect_event_objects_for_types` (l. 888) and the per-object grouping in `check_implication` only look at events where an `ot1` object occurs. Add a comment.

**Suggested comment** at `check_implication`:

```rust
/// Events without objects of `ot1` are not considered: the empty set is not a valid
/// identity for the implying type.
```

**Test H5** (guards the decision): tree `id(o⇒i, →( a[rel o,i; def o], b[rel o,i; def o] ))`, log `a{o1,i3}, b{o1,i3}, a{i1}, b{i2}`. Expect log `implies(a,b : o⇒i)` = 0. Passes today.

### 5a. Principle: an implication the log never exercises is not fulfilled

**Decision (van Detten):** the goal is conformance checking. If the tree requires a pattern but the log contains no events that could show it, that must be penalised. A log identity pattern is therefore **satisfied only if the log supports it and nothing violates it**. Otherwise it is 1 (violated). §7 is a special case of this.

**Support rule.** This rule is our concrete reading of the principle. It is encoded in H6, H14 and H15; please confirm or adjust it.

> `implies(a,b : ot1⇒ot2)` is supported iff some object of type `ot1` occurs in at least one `a`-event **and** in at least one `b`-event. For `a = b`, this means: in at least one `a`-event.

- Only then can the object-wise check (§4) actually compare the two activities.
- For `a = b`, requiring a single event keeps leaves that run once per object from being penalised (H15). Requiring two `a`-events per object instead would make every such pattern a violation.

**Current behaviour:** support is only required implicitly. `compute_log_identity_evaluation` (l. 842) skips a pair only if *no* event of `a` or `b` has an `ot1` or `ot2` object. Beyond that:
- `check1` (l. 941: every object, of either type, occurs with one set) can declare a pair satisfied **without any `ot1` object** (H6).
- `check2` declares a pair satisfied when the `ot1` objects of `a` and of `b` never overlap (H14).

**Change:**
- In `check_implication`, return *satisfied* only if the support rule holds and `check2` holds.
- Drop `check1`. When `ot1` objects exist, `check1` implies `check2`, so `check1` only ever mattered in the unsupported case.
- Put the rule in the doc comment.

```rust
/// The implication is satisfied only if it is supported by the log, i.e. some `ot1` object
/// occurs in an `a`-event and in a `b`-event (for `a == b`: in an `a`-event), and no `ot1`
/// object occurs with two different `ot1 ∪ ot2` sets. Unsupported implications count as
/// violated, so that model patterns without evidence in the log are penalised.
```

**Tests:**

| Test | Tree | Log | Expected log `implies(a,b : o⇒i)` | Now |
|---|---|---|---|---|
| H6 | `id(o⇒i, →( a[rel o,i; def o], b[rel o,i; def o], c[rel o,i] ))` | `a{i1}, b{i2}, c{o1,i3}` (no `o` at `a`, `b`) | 1 | 0 ❌ |
| H14 | `id(o⇒i, →( a[rel o,i], b[rel o,i; def o] ))` | `a{o1,i1}, b{i2}` (no `o` object in both) | 1 | 0 ❌ |
| H15 | `id(o⇒i, →( a[rel o,i], b[rel o,i] ))` | `a{o1,i1}, b{o1,i1}` (supported, consistent) | 0, and `implies(a,a : o⇒i)` = 0 | `(a,b)` ✅, `(a,a)` missing until §6 |

## 6. Identity patterns with a = b

**Decision:** pairs with `a = b` are allowed, and the code should say so. (`ot1 = ot2` stays excluded: such an implication can never be violated.)

**Current behaviour:** `a == b` is skipped in three places:
- `abstraction::compute_log_identity_evaluation` (l. 828), log side;
- `abstraction::collect_tree_identity_patterns` (l. 971), tree side;
- `footprint::build_identity_patterns` (l. 277), pattern universe.

**Change:**
- Remove the three `a == b` skips.
- For `a == b`, collect the events of `a` once, not twice. The hash sets make duplicates harmless, but it is cleaner.
- Keep `related_in_any` as the filter.
- Add a comment at `build_identity_patterns`:

```rust
// Identity patterns range over all activity pairs including a == b (an implication can be
// violated by two events of the same activity); ot1 == ot2 is excluded since it is trivially satisfied.
```

**Test H7:** tree `id(o⇒i, ↺( a[rel o,i; div o], τ ))`, log `a{o1,i1}, a{o1,i2}`. Expect:

| Pattern | Log | Tree |
|---|---|---|
| `implies(a,a : o⇒i)` | 1 | 0 |
| `implies(a,a : i⇒o)` | 0 | 1 |

Identity fitness 0.0 and precision 0.0. Today the patterns do not exist, and identity scores are 1.0 / 1.0.

## 7. A pair that never occurs in the log counts as a violation

**Decision:** keep the current behaviour. If `b` never occurs, the pattern `implies(a,b,…)` is 1 on the log side.

**Location:** `footprint::build_identity_patterns` (l. 292) pushes `!log_ident.contains(&key)`. `compute_log_identity_evaluation` (l. 842) skips pairs without events, so they never enter `satisfied`.

**Suggested comment** at l. 292:

```rust
// A pattern counts as violated (1) unless the implication was checked and satisfied in the log;
// pairs that never occur in the log (no events of a or b with these types) are therefore violations.
```

**Test H8** (guards the decision): tree `id(o⇒i, ×( a[rel o,i], b[rel o,i] ))`, log `a{o1,i1}, a{o2,i2}`. Expect log `implies(a,b : o⇒i)` = 1. Passes today.

## 8. Loop optionality: only redo parts are optional

**Decision.** The OCPT loop semantics (van Detten, Schumacher, Leemans, ICPM 2024, Sec. III.B) are:

```
S⟲1 = S1,   S⟲i = →( S⟲i−1, ×( Sτ, →( ×(S2,…,Sn), S1 ) ) )
```

- Every object passes the body `S1` at least once. So the body is **not** optional.
- Each further iteration picks exactly one redo part, and an object may leave after any iteration. So every redo part can occur zero times (**optional**), and both body and redo parts can occur several times (divergent: `a>1`).

Tree-side rule:

```
opt(a, ot) = 1  iff  ot ∈ rel(a) and
                     ( ot ∈ div of the leaf
                     ∨ a × node is on the path from the root to the leaf
                     ∨ the leaf lies in a redo child (index ≥ 1) of a ↺ node on that path )
```

**Current behaviour:**
- `abstraction::create_from_oc_process_tree` (l. 108–111) initialises optionality as a clone of `divergent_ev_type_per_ob_type`.
- `ocpt::compute_div` (l. 887) marks **every** descendant of a loop as divergent, which is correct for `a>1`.
- So every activity under a loop, the body included, becomes optional.
- `ocpt::compute_opt` (l. 938) has no loop case.

**Change:**
1. Initialise optionality from the **leaf** divergence only, not from the propagated `div` map.
2. In `compute_opt`, add an arm for `OCPTOperatorType::Loop(_)`: mark the related types of all descendants of `children[1..]` as optional (`change_descendants_to_related` on each redo child), then recurse into `children[0]` normally.
3. The existing `ExclusiveChoice` arm stays.

`compute_conv` / `compute_def` read `root_opt_ob_types`. After §1/§2 they no longer need it, so this change does not ripple there.

**Tests:**
- **H9:** tree `↺( a[rel o], b[rel o] )`, log `a{o1}, a{o2}, b{o2}, a{o2}`. Expect `opt(a,o)` = 0, `opt(b,o)` = 1, `div(a,o)` = 1, `div(b,o)` = 1. Currently `opt(a,o)` = 1.
- **H10:** tree `↺( a[rel o], b[rel o], c[rel o] )`, log `a,b,a,c,a` on `o1`. Expect:
  - `opt(a)` = 0, `opt(b)` = `opt(c)` = 1;
  - directly-follows has a→b and c→a, but no b→c (one redo part per iteration).

  The directly-follows part already passes.
- **H11:** tree `↺( →( a[rel o], ×( d[rel o], τ ) ), b[rel o] )`, log `a,b,a` on `o1`. Expect `opt(a)` = 0, `opt(d)` = 1 (choice), `opt(b)` = 1 (redo).

(Side note, no test: `Loop(Some(1))` allows a single iteration. Strictly, it should mark neither `div` nor redo `opt`. Check whether bounded loops are used anywhere before handling this.)

## 9. Duplicate activity labels overwrite each other

**Decision (van Detten: stick to the paper).** The last paragraph before the complexity discussion in Sec. 3.3 says that all extraction strategies also apply to duplicated labels. Leaves with the same label are treated as a single activity in the footprint, and that activity may show any behaviour that one of those leaves induces. For every per-activity map (rel, div, con, def, opt, and the identity relatedness filter), this means **the union over all leaves with that label**.

**Current behaviour:** per-node maps are merged with `.flat_map(...).collect::<HashMap<_, _>>()`. On a repeated event type the last child wins instead of the sets being unioned:
- `ocpt::compute_related` (l. 821–830);
- `ocpt::aggregate_children_ob_types_per_event_type` (l. 864), used for div (l. 929), leaf conv (l. 1006) and leaf def (l. 1037).

`compute_opt` already merges with `entry().or_default().extend(...)`, which is correct.

**Change:** replace both collects with a union merge, for example a small helper `merge_union(&mut HashMap<&EventType, HashSet<&ObjectType>>, iter)`. Also check `get_directly_follows_relations` for the same pattern; it was not tested.

**Tests:**
- **H13:** tree `→( a[rel o,i; con i], b[rel o,i], a[rel o] )`, log `a{o1,i1,i2}, b{o1,i1}, a{o1}`. Expect tree `rel(a,i)` = 1 and `con(a,i)` = 1. Currently both are 0: the second `a` leaf overwrites the first.
- **H12:** the same tree with the `a` leaves swapped. `rel` survives there (the last leaf wins), but `con(a,i)` fails because of §1. It should pass once §1 and §9 are both fixed.

---

## Not to change (verified correct in rust4pm, Python differs)

These are covered in `REPORT.md`, issues 1–7 and 15. Keep them as regression tests if convenient:
- Tree directly-follows extraction for nested sequences, ∧/× ends, links across skippable children, the ∧ skip rule, and loop body→body only with a skippable redo part.
- Log `div` means "an object takes part in more than one a-event".
- `Sync` adds both implication directions.
