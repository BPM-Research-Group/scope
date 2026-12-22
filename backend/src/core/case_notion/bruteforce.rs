use crate::core::case_notion::main::CaseMeasure;
use rustc_hash::{FxHashMap, FxHashSet};
use process_mining::OCEL;
use crate::core::case_notion::measures::{calculate_measures, weighted_total_score};
use crate::models::ocel::OCELEvent;
use std::collections::BTreeSet;
use crate::core::case_notion::advanced::{ advanced_case_notion_type_level };
use std::time::{Duration, Instant};
use serde_json::Value;

pub struct BruteForceResult {
    pub case_notion: FxHashSet<(Vec<String>, Vec<String>, Vec<(String, String)>)>,
    pub measures: Vec<CaseMeasure>,
    pub checked: usize,   // type sets scored so far
    pub total: usize,     // nr of all type sets
    pub timed_out: bool,
}

pub fn collect_type_relations(
    ocel: &OCEL,
) -> (FxHashSet<(String, String)>, FxHashSet<(String, String)>) {
    let obj_type: FxHashMap<&str, &str> = ocel
        .objects
        .iter()
        .map(|o| (o.id.as_str(), o.object_type.as_str()))
        .collect();

    let mut e2o_types: FxHashSet<(String, String)> = FxHashSet::default();
    let mut o2o_types: FxHashSet<(String, String)> = FxHashSet::default();

    for event in &ocel.events {
        // distinct object types occurring in this event
        let mut types_in_event: FxHashSet<&str> = FxHashSet::default();
        for rel in &event.relationships {
            if let Some(&ot) = obj_type.get(rel.object_id.as_str()) {
                types_in_event.insert(ot);
            }
        }

        // e2o at type level
        for &ot in &types_in_event {
            e2o_types.insert((event.event_type.clone(), ot.to_string()));
        }

        // o2o at type level: every unordered pair of types sharing this event
        let types: Vec<&str> = types_in_event.into_iter().collect();
        for i in 0..types.len() {
            for j in (i + 1)..types.len() {
                let (a, b) = if types[i] < types[j] {
                    (types[i], types[j])
                } else {
                    (types[j], types[i])
                };
                o2o_types.insert((a.to_string(), b.to_string()));
            }
        }
    }
    let mut e2o_sorted: Vec<_> = e2o_types.iter().collect();
    e2o_sorted.sort();
    let mut o2o_sorted: Vec<_> = o2o_types.iter().collect();
    o2o_sorted.sort();

    (e2o_types, o2o_types)
}

pub type TypeSet = (Vec<String>, Vec<String>);

// Returns a list of all connected sets of event/object types that contain at least one object type.
pub fn enumerate_type_sets(
    ocel: &OCEL,
    e2o_types: &FxHashSet<(String, String)>,
    o2o_types: &FxHashSet<(String, String)>,
) -> Vec<TypeSet> {
    //1. Constructs a graph net
    let mut nodes: Vec<(bool, String)> = Vec::new(); // (is_object, name)
    let mut ev_idx: FxHashMap<String, usize> = FxHashMap::default();
    let mut ob_idx: FxHashMap<String, usize> = FxHashMap::default();

    //registers object types as graph nodes
    let mut add_obj = |name: &str, nodes: &mut Vec<(bool, String)>| -> usize { 
        *ob_idx.entry(name.to_string()).or_insert_with(|| {
            nodes.push((true, name.to_string()));
            nodes.len() - 1
        })
    };
   
    for ot in &ocel.object_types {
        add_obj(&ot.name, &mut nodes);
    }
    for (_, ot) in e2o_types {
        add_obj(ot, &mut nodes);
    }
    for (a, b) in o2o_types {
        add_obj(a, &mut nodes);
        add_obj(b, &mut nodes);
    }

    //Event types only matter if they are connected to an object type
    for (et, _) in e2o_types {
        ev_idx.entry(et.clone()).or_insert_with(|| {
            nodes.push((false, et.clone()));
            nodes.len() - 1
        });
    }

    let n = nodes.len();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (et, ot) in e2o_types {
        let (e, o) = (ev_idx[et], ob_idx[ot]);
        adj[e].push(o);
        adj[o].push(e);
    }
    for (a, b) in o2o_types {
        let (x, y) = (ob_idx[a], ob_idx[b]);
        if x != y {
            adj[x].push(y);
            adj[y].push(x);
        }
    }
    for list in adj.iter_mut() {
        list.sort_unstable();
        list.dedup();
    }

    //2. enumerate every connected subgraph exactly once (ESU) ----
    let mut raw: Vec<Vec<usize>> = Vec::new();
    for v in 0..n {
        let mut closed = vec![false; n]; // nodes in the subset or adjacent to it
        closed[v] = true;
        let mut ext = Vec::new();
        for &u in &adj[v] {
            closed[u] = true;
            if u > v {
                ext.push(u);
            }
        }
        let mut sub = vec![v];
        extend_subgraph(&mut sub, ext, &closed, v, &adj, &mut raw);
    }

    //3. keep only sets with at least one object type, convert to names ----
    let mut result: Vec<TypeSet> = Vec::new();
    for sub in raw {
        if !sub.iter().any(|&i| nodes[i].0) {
            continue;
        }
        let mut events: Vec<String> = sub.iter().filter(|&&i| !nodes[i].0).map(|&i| nodes[i].1.clone()).collect();
        let mut objects: Vec<String> = sub.iter().filter(|&&i| nodes[i].0).map(|&i| nodes[i].1.clone()).collect();
        events.sort();
        objects.sort();
        result.push((events, objects));
    }
    // deterministic order: by total size, then lexicographically
    result.sort_by(|a, b| {
        (a.0.len() + a.1.len(), &a.1, &a.0).cmp(&(b.0.len() + b.1.len(), &b.1, &b.0))
    });

    result
}

/// ESU step: emits the current subset, then grows it by every allowed extension node.
/// Only nodes with an index > `v` are added, so each subset is produced exactly once.
fn extend_subgraph(
    sub: &mut Vec<usize>,
    mut ext: Vec<usize>,
    closed: &Vec<bool>,
    v: usize,
    adj: &Vec<Vec<usize>>,
    out: &mut Vec<Vec<usize>>,
) {
    out.push(sub.clone());
    while let Some(w) = ext.pop() {
        let mut new_ext = ext.clone();
        let mut new_closed = closed.clone();
        for &u in &adj[w] {
            if u > v && !closed[u] {
                new_ext.push(u); // exclusive neighbour of w
            }
            new_closed[u] = true;
        }
        sub.push(w);
        extend_subgraph(sub, new_ext, &new_closed, v, adj, out);
        sub.pop();
    }
}

pub struct LogIndex {
    pub event_identifiers: FxHashMap<
        String,
        (String, BTreeSet<String>, FxHashMap<String, BTreeSet<String>>),
    >,
    pub object_identifiers: FxHashMap<String, (String, Vec<String>)>,
    pub arches: FxHashSet<(String, String)>,
    pub event_lookup: FxHashMap<String, OCELEvent>,
    pub events_by_type: FxHashMap<String, Vec<String>>,
    pub objects_by_type: FxHashMap<String, Vec<String>>,
    pub object_type_of: FxHashMap<String, String>,
}

//LogIndex and build_log_index exist so that the lookup tables that calculate_measures needs are computed once 
// and then reused for every type set
pub fn build_log_index(ocel: &OCEL) -> LogIndex {
    let mut object_type_of: FxHashMap<String, String> = FxHashMap::default();
    let mut objects_by_type: FxHashMap<String, Vec<String>> = FxHashMap::default();
    let mut object_identifiers: FxHashMap<String, (String, Vec<String>)> = FxHashMap::default();

    for o in &ocel.objects {
        object_type_of.insert(o.id.clone(), o.object_type.clone());
        objects_by_type.entry(o.object_type.clone()).or_default().push(o.id.clone());
        object_identifiers.insert(o.id.clone(), (o.object_type.clone(), Vec::new()));
    }

    let mut event_identifiers = FxHashMap::default();
    let mut events_by_type: FxHashMap<String, Vec<String>> = FxHashMap::default();
    let mut event_lookup = FxHashMap::default();
    let mut arches = FxHashSet::default();

    for e in &ocel.events {
        events_by_type.entry(e.event_type.clone()).or_default().push(e.id.clone());
        event_lookup.insert(e.id.clone(), e.clone());

        let mut all_objects: BTreeSet<String> = BTreeSet::new();
        let mut by_type: FxHashMap<String, BTreeSet<String>> = FxHashMap::default();

        for rel in &e.relationships {
            let Some(ot) = object_type_of.get(&rel.object_id) else { continue };
            all_objects.insert(rel.object_id.clone());
            by_type.entry(ot.clone()).or_default().insert(rel.object_id.clone());
            arches.insert((e.id.clone(), rel.object_id.clone()));

            if let Some((_, evs)) = object_identifiers.get_mut(&rel.object_id) {
                if evs.last() != Some(&e.id) {
                    evs.push(e.id.clone());
                }
            }
        }
        event_identifiers.insert(e.id.clone(), (e.event_type.clone(), all_objects, by_type));
    }

    LogIndex { event_identifiers, object_identifiers, arches, event_lookup, events_by_type, objects_by_type, object_type_of }
}

/// Creates a case_notion based on the selected type_set
pub fn build_case_notion(
    type_set: &TypeSet,
    index: &LogIndex,
) -> (Vec<String>, Vec<String>, Vec<(String, String)>) {
    let (event_types, object_types) = type_set;
    let object_type_set: FxHashSet<&str> = object_types.iter().map(|s| s.as_str()).collect();

    let mut events: Vec<String> = event_types
        .iter()
        .filter_map(|et| index.events_by_type.get(et))
        .flatten()
        .cloned()
        .collect();
    let mut objects: Vec<String> = object_types
        .iter()
        .filter_map(|ot| index.objects_by_type.get(ot))
        .flatten()
        .cloned()
        .collect();
    events.sort();
    objects.sort();

    let mut e2o: Vec<(String, String)> = Vec::new();
    for e in &events {
        let (_, objs, _) = &index.event_identifiers[e];
        for o in objs {
            if object_type_set.contains(index.object_type_of[o].as_str()) {
                e2o.push((e.clone(), o.clone()));
            }
        }
    }

    (events, objects, e2o)
}

pub fn brute_force_case_notion(
        ocel: &OCEL, 
        weights: &Vec<f64>,
        time_limit: Option<Duration>, //no time possible
    ) -> BruteForceResult{
    let started = Instant::now(); //start timer

    //0. Make a list of all relations e2o and o2o //TODO this could be already be available du to the frontend graphic
    let (e2o_types, o2o_types) = collect_type_relations(ocel);

    //1. Make a list of all possible sets
    let type_sets = enumerate_type_sets(ocel, &e2o_types, &o2o_types);

    //2. Index incorporates all information (that does not change) that we need to calculate the measures
    let index = build_log_index(ocel);

    //3. Iterate over all options and save the best one in "best"
    let total_objects = ocel.objects.len();
    let total_events = ocel.events.len();
    let mut best: Option<(f64, FxHashSet<(Vec<String>, Vec<String>, Vec<(String, String)>)>, Vec<CaseMeasure>)> = None;
    let total_sets = type_sets.len();
    let mut checked = 0usize;
    let mut timed_out = false;

    for (i, type_set) in type_sets.iter().enumerate() {
        if let Some(limit) = time_limit {
            if started.elapsed() >= limit {
                timed_out = true;
                log::debug!("core, time limit reached after {}/{} sets", checked, total_sets);
                break;
            }
        }
        checked += 1;

        let mut case_notion = FxHashSet::default();
        case_notion.insert(build_case_notion(type_set, &index));

        let measures = calculate_measures( 
            &case_notion,
            &index.event_identifiers,
            &index.object_identifiers,
            &index.arches,
            total_objects,
            total_events,
            &index.event_lookup,
        );
        let score = weighted_total_score(&measures, weights);
        log::debug!(
            "[{}/{}] scoring | object types {:?} | event types {:?} | score {:.4}",
            i + 1,
            total_sets,
            type_set.1, // object types
            type_set.0, // event types
            score
        );

        if best.as_ref().map_or(true, |(best_score, _, _)| score > *best_score) {
            best = Some((score, case_notion, measures));
        }
    }

    //4.Returns the highest
    return match best {
        Some((score, case_notion, mut measures)) => {
            measures.push(CaseMeasure { name: "Total Score".to_string(), value: score });
            BruteForceResult { case_notion, measures, checked, total:total_sets, timed_out }
        }
        None => BruteForceResult {
            case_notion: FxHashSet::default(), measures: Vec::new(), checked, total: total_sets, timed_out,
        },
    }
}

pub fn bruteforce_case_notion_type_level(
    ocel: &OCEL,
    graph_value: &Value,
    case_notion: &FxHashSet<(Vec<String>, Vec<String>, Vec<(String, String)>)>,
) -> Value {
    let event_type_of: FxHashMap<&str, &str> = ocel
        .events
        .iter()
        .map(|e| (e.id.as_str(), e.event_type.as_str()))
        .collect();
    let object_type_of: FxHashMap<&str, &str> = ocel
        .objects
        .iter()
        .map(|o| (o.id.as_str(), o.object_type.as_str()))
        .collect();

    let mut selected_arcs: FxHashSet<(String, String)> = FxHashSet::default();
    for (_events, _objects, e2o) in case_notion {
        for (event_id, object_id) in e2o {
            if let (Some(et), Some(ot)) = (
                event_type_of.get(event_id.as_str()),
                object_type_of.get(object_id.as_str()),
            ) {
                selected_arcs.insert((ot.to_string(), et.to_string()));
            }
        }
    }

    advanced_case_notion_type_level(graph_value, &selected_arcs)
}