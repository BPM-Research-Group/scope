"""Acceptance tests for the rust4pm footprint, encoding the decisions in HANDOVER.md.

Usage: python verify_handover.py <path to footprint_harness binary>
Writes handover_cases/<id>/ (inputs + out_rust4pm.json) and handover_results.json.
Each test lists expected pattern values (rust4pm conventions: identity 1 = not satisfied / not enforced)
and optionally expected category scores [control, multiplicity, identity].
"""
import os
import subprocess
import sys

from common import ID, L, OP, TAU, dump, load, to_ocel2_json, to_rust
import evaluate
from evaluate import fmt_probe, norm_rust, probe

evaluate.IDENT_SAME_ACTIVITY = True  # HANDOVER.md §6: a == b is allowed

HERE = os.path.dirname(os.path.abspath(__file__))

TESTS = [
    dict(id="H1_tree_con_any_leaf", issue=8,
         events=[["a", ["o1", "i1", "i2"]], ["b", ["o1"]]],
         tree=OP("seq", L("a", ["o", "i"], con=["i"]), L("b", ["o"])),
         expect={("tree", "con", "a", "i"): 1}),
    dict(id="H2_tree_def_any_leaf", issue=9,
         events=[["a", ["o1", "i1"]], ["a", ["o2"]], ["b", ["o1"]], ["b", ["o2"]]],
         tree=OP("seq", L("a", ["o", "i"], def_=["i"]), L("b", ["o"])),
         expect={("tree", "def", "a", "i"): 1}),
    dict(id="H3_set_based_universe", issue=10,
         events=[["a", ["o1"]], ["x", ["o1"]]],
         tree=L("a", ["o"]),
         expect={}, scores={"fitness": [1 / 3, 0.5, None], "precision": [0.5, 1.0, None]}),
    dict(id="H4_identity_objectwise", issue=11,
         events=[["a", ["o1", "i1"]], ["b", ["o1", "o2", "i2"]]],
         tree=ID("o", "i", OP("seq", L("a", ["o", "i"]), L("b", ["o", "i"], con=["o"]))),
         expect={("log", "ident", "o", "i", "a", "b"): 1}),
    dict(id="H5_identity_empty_implying_set", issue=12,
         events=[["a", ["o1", "i3"]], ["b", ["o1", "i3"]], ["a", ["i1"]], ["b", ["i2"]]],
         tree=ID("o", "i", OP("seq", L("a", ["o", "i"], def_=["o"]), L("b", ["o", "i"], def_=["o"]))),
         expect={("log", "ident", "o", "i", "a", "b"): 0}),
    dict(id="H6_identity_only_empty_implying_sets", issue=12, open_question=True,
         events=[["a", ["i1"]], ["b", ["i2"]], ["c", ["o1", "i3"]]],
         tree=ID("o", "i", OP("seq", L("a", ["o", "i"], def_=["o"]), L("b", ["o", "i"], def_=["o"]),
                              L("c", ["o", "i"]))),
         expect={("log", "ident", "o", "i", "a", "b"): 1}),
    dict(id="H14_identity_partial_support", issue=12, open_question=True,
         events=[["a", ["o1", "i1"]], ["b", ["i2"]]],
         tree=ID("o", "i", OP("seq", L("a", ["o", "i"]), L("b", ["o", "i"], def_=["o"]))),
         expect={("log", "ident", "o", "i", "a", "b"): 1}),
    dict(id="H15_identity_same_activity_single_use", issue=13,
         events=[["a", ["o1", "i1"]], ["b", ["o1", "i1"]]],
         tree=ID("o", "i", OP("seq", L("a", ["o", "i"]), L("b", ["o", "i"]))),
         expect={("log", "ident", "o", "i", "a", "a"): 0, ("log", "ident", "o", "i", "a", "b"): 0}),
    dict(id="H7_identity_same_activity", issue=13,
         events=[["a", ["o1", "i1"]], ["a", ["o1", "i2"]]],
         tree=ID("o", "i", OP("loop", L("a", ["o", "i"], div=["o"]), TAU(["o", "i"]))),
         expect={("log", "ident", "o", "i", "a", "a"): 1, ("tree", "ident", "o", "i", "a", "a"): 0,
                 ("log", "ident", "i", "o", "a", "a"): 0, ("tree", "ident", "i", "o", "a", "a"): 1},
         scores={"fitness": [None, None, 0.0], "precision": [None, None, 0.0]}),
    dict(id="H8_identity_vacuous_is_violation", issue=14,
         events=[["a", ["o1", "i1"]], ["a", ["o2", "i2"]]],
         tree=ID("o", "i", OP("xor", L("a", ["o", "i"]), L("b", ["o", "i"]))),
         expect={("log", "ident", "o", "i", "a", "b"): 1}),
    dict(id="H9_loop_opt_redo_only", issue=16,
         events=[["a", ["o1"]], ["a", ["o2"]], ["b", ["o2"]], ["a", ["o2"]]],
         tree=OP("loop", L("a", "o"), L("b", "o")),
         expect={("tree", "opt", "a", "o"): 0, ("tree", "opt", "b", "o"): 1,
                 ("tree", "div", "a", "o"): 1, ("tree", "div", "b", "o"): 1}),
    dict(id="H10_loop_multiple_redo", issue=16,
         events=[["a", ["o1"]], ["b", ["o1"]], ["a", ["o1"]], ["c", ["o1"]], ["a", ["o1"]]],
         tree=OP("loop", L("a", "o"), L("b", "o"), L("c", "o")),
         expect={("tree", "opt", "a", "o"): 0, ("tree", "opt", "b", "o"): 1, ("tree", "opt", "c", "o"): 1,
                 ("tree", "df", "o", "b", "c"): 0, ("tree", "df", "o", "a", "b"): 1,
                 ("tree", "df", "o", "c", "a"): 1}),
    dict(id="H11_loop_body_in_choice_redo", issue=16,
         events=[["a", ["o1"]], ["b", ["o1"]], ["a", ["o1"]]],
         tree=OP("loop", OP("seq", L("a", "o"), OP("xor", L("d", "o"), TAU(["o"]))), L("b", "o")),
         expect={("tree", "opt", "a", "o"): 0, ("tree", "opt", "d", "o"): 1, ("tree", "opt", "b", "o"): 1}),
    dict(id="H12_duplicate_labels_union", issue="new",
         events=[["a", ["o1"]], ["b", ["o1", "i1"]], ["a", ["o1", "i1", "i2"]]],
         tree=OP("seq", L("a", ["o"]), L("b", ["o", "i"]), L("a", ["o", "i"], con=["i"])),
         expect={("tree", "rel", "a", "i"): 1, ("tree", "con", "a", "i"): 1}),
    dict(id="H13_duplicate_labels_union_reversed", issue="new",
         events=[["a", ["o1", "i1", "i2"]], ["b", ["o1", "i1"]], ["a", ["o1"]]],
         tree=OP("seq", L("a", ["o", "i"], con=["i"]), L("b", ["o", "i"]), L("a", ["o"])),
         expect={("tree", "rel", "a", "i"): 1, ("tree", "con", "a", "i"): 1}),
]


def main():
    binary = sys.argv[1]
    results = []
    for t in TESTS:
        d = os.path.join(HERE, "handover_cases", t["id"])
        os.makedirs(d, exist_ok=True)
        dump(f"{d}/events.json", t["events"])
        dump(f"{d}/log.json", to_ocel2_json(t["events"]))
        dump(f"{d}/tree.json", t["tree"])
        dump(f"{d}/tree_rust.json", {"root": to_rust(t["tree"])})
        subprocess.run([binary, d], check=True)
        ru = load(f"{d}/out_rust4pm.json")
        c = {"rust4pm": {"log": norm_rust(ru["log"]), "tree": norm_rust(ru["tree"]), "conformance": ru["conformance"]}}
        checks = []
        for (side, *p), want in t["expect"].items():
            got = probe(c, "rust4pm", side, tuple(p))
            checks.append({"what": f"{side}: {fmt_probe(tuple(p))}", "expected": want, "actual": got, "ok": got == want})
        for key, vals in t.get("scores", {}).items():
            for k, want in enumerate(vals):
                if want is None:
                    continue
                got = ru["conformance"][key][k]
                checks.append({"what": f"{['control', 'multiplicity', 'identity'][k]} {key}",
                               "expected": round(want, 3), "actual": round(got, 3), "ok": abs(got - want) < 1e-9})
        results.append({"id": t["id"], "issue": t["issue"], "open_question": t.get("open_question", False),
                        "tree_valid": ru["tree_valid"], "checks": checks,
                        "passes": all(x["ok"] for x in checks)})
        print(f"{t['id']:40s} {'PASS' if results[-1]['passes'] else 'FAIL'}")
        for x in checks:
            if not x["ok"]:
                print(f"    {x['what']}: expected {x['expected']}, got {x['actual']}")
    dump(os.path.join(HERE, "handover_results.json"), results)


if __name__ == "__main__":
    main()
