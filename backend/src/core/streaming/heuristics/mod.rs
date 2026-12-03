//! Eviction heuristics.
//!
//! The cache replacement strategies of Liss et al. (positions replace timestamps; ties go to the
//! least key):
//!
//! | Heuristic | private statistic p(k)               | h(b, p, i)                     |
//! |-----------|--------------------------------------|--------------------------------|
//! | FIFO      | position of the first insertion      | argmin p(k), O(log c)          |
//! | LRU       | position of the last insertion       | argmin p(k), O(log c)          |
//! | LFU       | number of insertions                 | argmin p(k), O(log c)          |
//! | LFU-DA    | (first position f_k, count n_k)      | argmin norm(f_k)+norm(n_k), O(c) |
//! | Random    | none                                 | seeded uniform choice, O(1)    |
//!
//! The lifecycle heuristic ([`LifecycleHeuristic`]) evicts the object that exceeds its expected
//! lifetime the most, learnt from a bounded histogram of the lifecycles of evicted objects.
//!
//! New heuristics implement [`Heuristic`] and are added to [`catalog`] and [`make`].

mod fifo;
mod lfu;
mod lfu_da;
mod lifecycle;
mod lru;
mod random;
mod ranked;

pub use fifo::Fifo;
pub use lfu::Lfu;
pub use lfu_da::LfuDa;
pub use lifecycle::{LifecycleHeuristic, LifecycleParams, expected_lifetime};
pub use lru::Lru;
pub use random::{RandomParams, RandomReplacement};

use serde::{Deserialize, Serialize};

use crate::core::streaming::framework::{Clock, ConfigError, Heuristic, HeuristicConfig, Key};

/// A heuristic as the catalog describes it.
#[derive(Clone, Debug, Serialize)]
pub struct HeuristicInfo {
    pub name: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    /// Whether the served buffer's values must provide an object type and a last activity.
    pub needs_lifecycle: bool,
    pub default_params: serde_json::Value,
    /// The private buffers: their names and capacities ("c" is the capacity of the served buffer).
    pub private_buffers: Vec<(&'static str, &'static str)>,
}

/// Parameters of heuristics without parameters: only `null` or `{}` is accepted.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct NoParams {}

/// All registered heuristics.
pub fn catalog() -> Vec<HeuristicInfo> {
    let none = || serde_json::json!({});
    vec![
        HeuristicInfo {
            name: Fifo::<u32>::NAME,
            label: "FIFO",
            description: "Evicts the key that entered the buffer first.",
            needs_lifecycle: false,
            default_params: none(),
            private_buffers: vec![("first", "c")],
        },
        HeuristicInfo {
            name: Lru::<u32>::NAME,
            label: "LRU",
            description: "Evicts the key whose last insertion is the oldest.",
            needs_lifecycle: false,
            default_params: none(),
            private_buffers: vec![("last", "c")],
        },
        HeuristicInfo {
            name: Lfu::<u32>::NAME,
            label: "LFU",
            description: "Evicts the key with the fewest insertions since it entered.",
            needs_lifecycle: false,
            default_params: none(),
            private_buffers: vec![("count", "c")],
        },
        HeuristicInfo {
            name: LfuDa::<u32>::NAME,
            label: "LFU-DA",
            description: "Evicts the key minimising the normalised position of its first \
                          insertion plus its normalised insertion count.",
            needs_lifecycle: false,
            default_params: none(),
            private_buffers: vec![("first, count", "c")],
        },
        HeuristicInfo {
            name: RandomReplacement::NAME,
            label: "Random",
            description: "Evicts a buffered key chosen uniformly at random (seeded).",
            needs_lifecycle: false,
            default_params: serde_json::to_value(RandomParams::default()).unwrap(),
            private_buffers: vec![],
        },
        HeuristicInfo {
            name: LifecycleHeuristic::<u32>::NAME,
            label: "Lifecycle",
            description: "Evicts the object that exceeds its expected lifetime the most; the \
                          lifetime is learnt from a bounded histogram of evicted lifecycles.",
            needs_lifecycle: true,
            default_params: serde_json::to_value(LifecycleParams::default()).unwrap(),
            private_buffers: vec![
                ("last", "c"),
                ("histogram", "c_hist"),
                ("histogram/count", "c_hist"),
            ],
        },
    ]
}

/// Creates the heuristic of one buffer from its configuration.
///
/// `has_lifecycle` says whether the buffer's values provide lifecycles.
pub fn make<K: Key>(
    config: &HeuristicConfig,
    capacity: Option<usize>,
    clock: &Clock,
    has_lifecycle: bool,
) -> Result<Box<dyn Heuristic<K>>, ConfigError> {
    let no_params = || config.params::<NoParams>().map(|_| ());
    let heuristic: Box<dyn Heuristic<K>> = match config.name.as_str() {
        Fifo::<K>::NAME => {
            no_params()?;
            Box::new(Fifo::new(capacity))
        }
        Lru::<K>::NAME => {
            no_params()?;
            Box::new(Lru::new(capacity))
        }
        Lfu::<K>::NAME => {
            no_params()?;
            Box::new(Lfu::new(capacity))
        }
        LfuDa::<K>::NAME => {
            no_params()?;
            Box::new(LfuDa::new(capacity))
        }
        RandomReplacement::NAME => {
            Box::new(RandomReplacement::new(&config.params::<RandomParams>()?))
        }
        LifecycleHeuristic::<K>::NAME => {
            if !has_lifecycle {
                return Err(ConfigError(
                    "the lifecycle heuristic needs a buffer whose values have an object type and \
                     an activity"
                        .into(),
                ));
            }
            let params: LifecycleParams = config.params()?;
            params.validate().map_err(ConfigError)?;
            Box::new(LifecycleHeuristic::new(params, capacity, clock.clone()))
        }
        other => return Err(ConfigError(format!("unknown heuristic: {other}"))),
    };
    Ok(heuristic)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_catalog_entry_can_be_made() {
        for info in catalog() {
            let config = HeuristicConfig::with_params(info.name, info.default_params.clone());
            let heuristic = make::<u32>(&config, Some(4), &Clock::new(), true).unwrap();
            assert_eq!(heuristic.name(), info.name);
        }
    }

    #[test]
    fn invalid_configs_are_rejected() {
        let clock = Clock::new();
        assert!(make::<u32>(&HeuristicConfig::named("belady"), Some(4), &clock, false).is_err());
        assert!(make::<u32>(&HeuristicConfig::named("lifecycle"), Some(4), &clock, false).is_err());
        let fifo_with_params = HeuristicConfig::with_params("fifo", serde_json::json!({"x": 1}));
        assert!(make::<u32>(&fifo_with_params, Some(4), &clock, false).is_err());
        let bad_lifecycle =
            HeuristicConfig::with_params("lifecycle", serde_json::json!({"t_int": 5, "t_max": 5}));
        assert!(make::<u32>(&bad_lifecycle, Some(4), &clock, true).is_err());
    }
}
