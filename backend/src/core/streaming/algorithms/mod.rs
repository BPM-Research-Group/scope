//! Online algorithms and their registry.
//!
//! To add an online buffer algorithm, implement
//! [`OnlineBufferAlgorithm`](super::framework::OnlineBufferAlgorithm) in a module here and add
//! `buffered::<YourAlgorithm>()` to [`REGISTRY`]. The catalog then describes it (with its buffers
//! and their defaults) and [`build`] runs it from a [`RunConfig`].

mod directly_follows;
pub mod ocpt;

pub use directly_follows::DirectlyFollows;
pub use ocpt::{OcptMiner, OcptMinerParams};

use serde::Serialize;

use super::framework::{
    BufferInfo, BufferRun, BuildOptions, ConfigError, ModelKind, OnlineAlgorithm,
    OnlineBufferAlgorithm, RunConfig,
};

/// How an algorithm keeps its state.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AlgorithmKind {
    /// In configurable, bounded buffers.
    Buffered,
    /// Without a memory bound (e.g. the online OCPT miner).
    Unbounded,
}

/// What the catalog shows about an algorithm.
#[derive(Clone, Debug, Serialize)]
pub struct AlgorithmInfo {
    pub key: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    /// The kinds of the emitted models.
    pub models: Vec<ModelKind>,
    pub kind: AlgorithmKind,
    pub default_params: serde_json::Value,
    /// The buffers of a run with default parameters, with full (scoped) names.
    pub buffers: Vec<BufferInfo>,
}

/// An entry of the registry.
pub struct Registered {
    pub key: &'static str,
    pub info: fn() -> AlgorithmInfo,
    pub build: fn(&RunConfig) -> Result<Box<dyn OnlineAlgorithm>, ConfigError>,
}

/// The registry entry of an online buffer algorithm.
pub const fn buffered<A: OnlineBufferAlgorithm>() -> Registered {
    Registered {
        key: A::KEY,
        info: buffered_info::<A>,
        build: |config| Ok(Box::new(BufferRun::<A>::from_config(config)?)),
    }
}

fn buffered_info<A: OnlineBufferAlgorithm>() -> AlgorithmInfo {
    let run = BufferRun::<A>::new(A::Params::default(), &BuildOptions::default())
        .expect("an algorithm builds with its default parameters");
    AlgorithmInfo {
        key: A::KEY,
        label: A::LABEL,
        description: A::DESCRIPTION,
        models: vec![A::MODEL],
        kind: AlgorithmKind::Buffered,
        default_params: serde_json::to_value(A::Params::default()).expect("parameters serialize"),
        buffers: run.buffer_infos().to_vec(),
    }
}

pub const REGISTRY: &[Registered] = &[buffered::<DirectlyFollows>(), OcptMiner::REGISTERED];

pub fn catalog() -> Vec<AlgorithmInfo> {
    REGISTRY.iter().map(|r| (r.info)()).collect()
}

pub fn find(key: &str) -> Option<&'static Registered> {
    REGISTRY.iter().find(|r| r.key == key)
}

/// Builds the run of a configuration.
pub fn build(config: &RunConfig) -> Result<Box<dyn OnlineAlgorithm>, ConfigError> {
    let registered = find(&config.algorithm)
        .ok_or_else(|| ConfigError(format!("unknown algorithm {}", config.algorithm)))?;
    (registered.build)(config)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_unique() {
        let mut keys: Vec<_> = REGISTRY.iter().map(|r| r.key).collect();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), REGISTRY.len());
    }

    #[test]
    fn catalog_lists_the_buffers_with_defaults() {
        let df = catalog().into_iter().find(|a| a.key == "df").unwrap();
        let buffers: Vec<_> = df
            .buffers
            .iter()
            .map(|b| (b.name.as_str(), b.default_capacity))
            .collect();
        assert_eq!(
            buffers,
            [
                ("obj", 500),
                ("act", 200),
                ("arc", 1000),
                ("start", 200),
                ("end", 200)
            ]
        );
        assert!(df.buffers[0].lifecycle);
    }

    #[test]
    fn builds_from_json() {
        let config: RunConfig = serde_json::from_value(serde_json::json!({
            "algorithm": "df",
            "buffers": { "obj": { "capacity": 10, "heuristic": { "name": "lifecycle" } } },
            "track_premature": true,
        }))
        .unwrap();
        let run = build(&config).unwrap();
        assert_eq!(run.key(), "df");
        let obj = run.buffers().into_iter().find(|b| b.name == "obj").unwrap();
        assert_eq!(obj.capacity, Some(10));
        assert_eq!(obj.heuristic.as_deref(), Some("lifecycle"));
    }

    #[test]
    fn rejects_unknown_algorithms_and_buffers() {
        let unknown = RunConfig {
            algorithm: "nope".into(),
            ..RunConfig::default()
        };
        assert!(build(&unknown).is_err());
        let config: RunConfig = serde_json::from_value(serde_json::json!({
            "algorithm": "df",
            "buffers": { "objects": { "capacity": 10 } },
        }))
        .unwrap();
        assert!(build(&config).is_err());
    }
}
