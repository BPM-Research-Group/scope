//! Configuration of buffers: capacity and heuristic.
//!
//! An algorithm defines what its buffers store; the capacity and heuristic of each buffer are
//! configuration, so the same algorithm runs with any of them. The format is plain JSON, shared
//! by the API and evaluation scripts.

use std::fmt;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

/// A heuristic chosen by name, with its parameters.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HeuristicConfig {
    pub name: String,
    #[serde(default, skip_serializing_if = "serde_json::Value::is_null")]
    pub params: serde_json::Value,
}

impl HeuristicConfig {
    pub fn named(name: &str) -> Self {
        Self {
            name: name.to_string(),
            params: serde_json::Value::Null,
        }
    }

    pub fn with_params(name: &str, params: serde_json::Value) -> Self {
        Self {
            name: name.to_string(),
            params,
        }
    }

    /// The parameters as `P`; missing parameters take their defaults.
    pub fn params<P: DeserializeOwned + Default>(&self) -> Result<P, ConfigError> {
        if self.params.is_null() {
            return Ok(P::default());
        }
        serde_json::from_value(self.params.clone())
            .map_err(|e| ConfigError(format!("heuristic {}: {e}", self.name)))
    }
}

impl Default for HeuristicConfig {
    fn default() -> Self {
        Self::named("fifo")
    }
}

/// The capacity and heuristic of one buffer.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BufferConfig {
    pub capacity: usize,
    #[serde(default)]
    pub heuristic: HeuristicConfig,
}

impl BufferConfig {
    pub fn new(capacity: usize, heuristic: HeuristicConfig) -> Self {
        Self {
            capacity,
            heuristic,
        }
    }
}

/// A configuration that does not fit the algorithm or the catalog.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConfigError(pub String);

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ConfigError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn heuristic_defaults_to_fifo_without_params() {
        let config: BufferConfig = serde_json::from_str(r#"{"capacity": 10}"#).unwrap();
        assert_eq!(config.heuristic, HeuristicConfig::named("fifo"));
    }

    #[test]
    fn unknown_fields_are_rejected() {
        let result: Result<BufferConfig, _> =
            serde_json::from_str(r#"{"capacity": 10, "size": 3}"#);
        assert!(result.is_err());
    }
}
