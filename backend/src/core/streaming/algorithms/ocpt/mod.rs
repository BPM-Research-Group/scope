//! The online OCPT miner (DF² with the inductive miner on snapshots).
//!
//! [`miner::MinerState`] keeps its state without configurable buffers; its optional heuristics
//! forget inactive objects on their own schedule. [`OcptMiner`] runs it as an [`OnlineAlgorithm`]
//! on the same streams as the buffer algorithms. It reports no buffers and [`Memory::Unbounded`].

pub mod miner;
#[cfg(test)]
mod miner_tests;

use std::borrow::Cow;

use serde::{Deserialize, Serialize};

use super::{AlgorithmInfo, AlgorithmKind, Registered};
use crate::core::streaming::components::dfg_of;
use crate::core::streaming::framework::{
    BufferStatus, ConfigError, EmittedModel, ModelKind, OnlineAlgorithm, RunConfig,
};
use crate::core::streaming::stream::{StreamItem, StreamOptions};
use crate::core::streaming::symbols::Symbols;
use crate::models::dfg::OCDirectlyFollowsGraph;
use crate::models::ocel::{OCELEvent, OCELRelationship};
use miner::{HeuristicsConfig, MinerState};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct OcptMinerParams {
    /// Forget an object set of a divergence check once it was seen to diverge (always on in the
    /// event-stream module).
    pub free_memory: bool,
    /// Run the miner's cleanup heuristics.
    pub use_heuristics: bool,
    /// The configuration of the cleanup heuristics.
    pub heuristics: HeuristicsConfig,
}

impl Default for OcptMinerParams {
    fn default() -> Self {
        Self {
            free_memory: true,
            use_heuristics: false,
            heuristics: HeuristicsConfig::default(),
        }
    }
}

pub struct OcptMiner {
    state: MinerState,
    position: u64,
    stream: StreamOptions,
}

impl OcptMiner {
    pub const KEY: &'static str = "ocpt";

    pub fn new(mut params: OcptMinerParams) -> Self {
        // The unified heuristic decides per object when to forget it, so it runs on every event
        // (as the event-stream module always configured it); the interval only applies otherwise.
        if params.heuristics.use_unified_heuristics {
            params.heuristics.cleanup_interval = 1;
        }
        Self {
            state: MinerState {
                free_memory: params.free_memory,
                enable_heuristics: params.use_heuristics,
                heuristics_config: params.heuristics,
                ..MinerState::default()
            },
            position: 0,
            stream: StreamOptions::EVENTS,
        }
    }

    pub const REGISTERED: Registered = Registered {
        key: Self::KEY,
        info: Self::info,
        build: Self::build,
    };

    fn info() -> AlgorithmInfo {
        AlgorithmInfo {
            key: Self::KEY,
            label: "OCPT (BPM-W-26)",
            description: "The online object-centric process tree miner of the event-stream \
                module. It keeps its state without a memory bound; optional heuristics forget \
                inactive objects.",
            models: vec![ModelKind::Ocdfg, ModelKind::Ocpt],
            kind: AlgorithmKind::Unbounded,
            default_params: serde_json::to_value(OcptMinerParams::default())
                .expect("parameters serialize"),
            buffers: Vec::new(),
        }
    }

    fn build(config: &RunConfig) -> Result<Box<dyn OnlineAlgorithm>, ConfigError> {
        if !config.build.buffers.is_empty() {
            return Err(ConfigError(format!("{} has no buffers", Self::KEY)));
        }
        let params: OcptMinerParams = if config.params.is_null() {
            OcptMinerParams::default()
        } else {
            serde_json::from_value(config.params.clone())
                .map_err(|e| ConfigError(format!("{}: {e}", Self::KEY)))?
        };
        let mut algorithm = Self::new(params);
        if let Some(stream) = config.stream {
            algorithm.stream = stream;
        }
        Ok(Box::new(algorithm))
    }
}

impl OnlineAlgorithm for OcptMiner {
    fn key(&self) -> &'static str {
        Self::KEY
    }

    fn stream_options(&self) -> StreamOptions {
        self.stream
    }

    /// Rebuilds the OCEL event; the miner learns object types from the relations as they arrive.
    fn step(&mut self, item: &StreamItem, symbols: &Symbols) {
        self.position += 1;
        let Some(event) = item.event() else {
            return;
        };
        let relationships = event
            .relations
            .iter()
            .map(|r| {
                let object_id = symbols.object(r.obj).to_string();
                self.state
                    .object_to_type
                    .entry(object_id.clone())
                    .or_insert_with(|| symbols.object_type(r.object_type).to_string());
                OCELRelationship {
                    object_id,
                    qualifier: symbols.qualifier(r.qualifier).to_string(),
                }
            })
            .collect();
        self.state.process_event(OCELEvent {
            id: symbols.event(event.id).to_string(),
            event_type: symbols.activity(event.activity).to_string(),
            time: item.time,
            attributes: Vec::new(),
            relationships,
        });
    }

    fn position(&self) -> u64 {
        self.position
    }

    fn model_kinds(&self) -> Vec<ModelKind> {
        vec![ModelKind::Ocdfg, ModelKind::Ocpt]
    }

    /// The divergence-free OC-DFG the tree is mined from, and the tree once an event was seen.
    fn emit(&self, _symbols: &Symbols) -> Vec<EmittedModel> {
        let mut models = vec![EmittedModel::new(ModelKind::Ocdfg, &oc_dfg(&self.state))];
        if !self.state.activity_counts.is_empty() {
            let tree = self.state.get_snapshot().run_inductive_miner();
            models.push(EmittedModel::new(ModelKind::Ocpt, &tree));
        }
        models
    }

    fn buffers(&self) -> Vec<BufferStatus> {
        Vec::new()
    }
}

/// The OC-DFG of the miner state without arcs between two activities that are divergent for the
/// arc's object type (as in the DFG the tree is mined from). Activity frequencies count events
/// per object type.
fn oc_dfg(state: &MinerState) -> OCDirectlyFollowsGraph<'static> {
    let name = |id: u32| state.pool.get_str(id).to_string();
    let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    let divergent = |act: u32, ot: u32| {
        state
            .divergent_activities
            .get(&act)
            .is_some_and(|ots| ots.contains(&ot))
    };
    let mut model = OCDirectlyFollowsGraph::new();
    for (&(act, ot), &n) in &state.activity_otype_event_counts {
        dfg_of(&mut model, name(ot)).add_activity(name(act), count(n));
    }
    for (&(a, b, ot), &n) in &state.internal_ocdfg {
        if !(divergent(a, ot) && divergent(b, ot)) {
            dfg_of(&mut model, name(ot)).add_df_relation(
                Cow::Owned(name(a)),
                Cow::Owned(name(b)),
                count(n),
            );
        }
    }
    for &(act, ot) in state.internal_start_activities.keys() {
        dfg_of(&mut model, name(ot)).add_start_activity(name(act));
    }
    for (obj, &(act, _)) in &state.last_event_per_object {
        if let Some(&ot) = state.object_type_map.get(obj) {
            dfg_of(&mut model, name(ot)).add_end_activity(name(act));
        }
    }
    model
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::algorithms::build;
    use crate::core::streaming::framework::Memory;
    use crate::core::streaming::stream::tests::event;

    #[test]
    fn mines_a_tree_from_the_stream() {
        let mut symbols = Symbols::default();
        let items = [
            event(&mut symbols, "place", &[("o1", "order")]),
            event(&mut symbols, "pay", &[("o1", "order")]),
            event(&mut symbols, "place", &[("o2", "order")]),
            event(&mut symbols, "pay", &[("o2", "order")]),
        ];
        let config = RunConfig {
            algorithm: OcptMiner::KEY.into(),
            ..RunConfig::default()
        };
        let mut run = build(&config).unwrap();
        let empty = run.emit(&symbols);
        assert_eq!(empty.len(), 1);
        assert_eq!(empty[0].kind, ModelKind::Ocdfg);
        for item in &items {
            run.step(item, &symbols);
        }
        assert_eq!(run.position(), 4);
        assert_eq!(run.memory(), Memory::Unbounded);
        let models = run.emit(&symbols);
        let kinds: Vec<_> = models.iter().map(|m| m.kind).collect();
        assert_eq!(kinds, run.model_kinds());
        let tree = models[1].data.to_string();
        assert!(tree.contains("place") && tree.contains("pay"), "{tree}");
        let orders = &models[0].data["object_type_to_dfg"]["order"];
        assert_eq!(
            orders["directly_follows_relations"],
            serde_json::json!([[["place", "pay"], 2]])
        );
    }

    #[test]
    fn rejects_buffer_configuration() {
        let config: RunConfig = serde_json::from_value(serde_json::json!({
            "algorithm": OcptMiner::KEY,
            "buffers": { "obj": { "capacity": 10 } },
        }))
        .unwrap();
        assert!(build(&config).is_err());
    }
}
