//! The online OCPT miner of `core::event_stream` (which predates the framework) as an
//! [`OnlineAlgorithm`], so it can run on the same streams as the buffer algorithms.
//!
//! Its memory is not bounded by buffers: it reports no buffers and [`Memory::Unbounded`]. Its
//! optional heuristics free memory on their own schedule.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::{AlgorithmInfo, AlgorithmKind, Registered};
use crate::core::event_stream::miner::{HeuristicsConfig, MinerState};
use crate::core::streaming::framework::{BufferStatus, ConfigError, OnlineAlgorithm, RunConfig};
use crate::core::streaming::stream::{StreamItem, StreamOptions};
use crate::core::streaming::symbols::Symbols;
use crate::models::ocel::{OCELEvent, OCELRelationship};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LegacyOcptParams {
    /// Forget an object set of a divergence check once it was seen to diverge.
    #[serde(default)]
    pub free_memory: bool,
    /// Run the miner's cleanup heuristics with this configuration.
    #[serde(default)]
    pub heuristics: Option<HeuristicsConfig>,
}

pub struct LegacyOcpt {
    state: MinerState,
    position: u64,
    stream: StreamOptions,
}

impl LegacyOcpt {
    pub const KEY: &'static str = "ocpt_unbounded";

    pub fn new(params: LegacyOcptParams) -> Self {
        Self {
            state: MinerState {
                free_memory: params.free_memory,
                enable_heuristics: params.heuristics.is_some(),
                heuristics_config: params.heuristics.unwrap_or_default(),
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
            label: "Online OCPT miner (unbounded)",
            description: "The online object-centric process tree miner of the event-stream \
                module. It keeps its state without a memory bound; optional heuristics forget \
                inactive objects.",
            model: "OCPT",
            kind: AlgorithmKind::Unbounded,
            default_params: serde_json::to_value(LegacyOcptParams::default())
                .expect("parameters serialize"),
            buffers: Vec::new(),
        }
    }

    fn build(config: &RunConfig) -> Result<Box<dyn OnlineAlgorithm>, ConfigError> {
        if !config.build.buffers.is_empty() {
            return Err(ConfigError(format!("{} has no buffers", Self::KEY)));
        }
        let params: LegacyOcptParams = if config.params.is_null() {
            LegacyOcptParams::default()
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

impl OnlineAlgorithm for LegacyOcpt {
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

    fn emit_json(&self, _symbols: &Symbols) -> serde_json::Value {
        if self.state.activity_counts.is_empty() {
            return serde_json::Value::Null;
        }
        let tree = self.state.get_snapshot().run_inductive_miner();
        serde_json::to_value(tree).expect("the OCPT serializes")
    }

    fn buffers(&self) -> Vec<BufferStatus> {
        Vec::new()
    }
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
            algorithm: LegacyOcpt::KEY.into(),
            ..RunConfig::default()
        };
        let mut run = build(&config).unwrap();
        assert!(run.emit_json(&symbols).is_null());
        for item in &items {
            run.step(item, &symbols);
        }
        assert_eq!(run.position(), 4);
        assert_eq!(run.memory(), Memory::Unbounded);
        let tree = run.emit_json(&symbols).to_string();
        assert!(tree.contains("place") && tree.contains("pay"), "{tree}");
    }

    #[test]
    fn rejects_buffer_configuration() {
        let config: RunConfig = serde_json::from_value(serde_json::json!({
            "algorithm": LegacyOcpt::KEY,
            "buffers": { "obj": { "capacity": 10 } },
        }))
        .unwrap();
        assert!(build(&config).is_err());
    }
}
