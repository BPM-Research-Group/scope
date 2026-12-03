//! The framework: buffers, heuristics, online buffer algorithms and runs.
//!
//! A buffer `B = (c, H)` holds at most `c` keys. Algorithms change it only with `ins` and `del`.
//! `ins` of a new key into a full buffer asks the heuristic `H` for a key to evict and returns the
//! evicted entry. A heuristic sees the buffer's content and its own private buffers, and updates
//! the latter on every insertion, eviction and deletion of the buffer it serves.

mod algorithm;
mod buffer;
mod clock;
mod config;
mod coupling;
mod heuristic;
mod model;
mod run;

pub use algorithm::{
    BufferInfo, BufferSpec, BuildContext, BuildOptions, OnlineBufferAlgorithm,
};
pub use buffer::{Buffer, BufferStats, BufferStatus, Memory};
pub use clock::Clock;
pub use config::{BufferConfig, ConfigError, HeuristicConfig};
pub use coupling::{CoupledBuffer, Coupling, Member, Members};
pub use heuristic::{ContentView, HasLifecycle, Heuristic, Lifecycle, PrivateMap};
pub use model::{EmittedModel, ModelKind, agree};
pub use run::{BufferRun, OnlineAlgorithm, RunConfig};

use std::fmt::Debug;
use std::hash::Hash;

/// Requirements on buffer keys. `Ord` is the fixed order that breaks ties between equally ranked
/// keys, so that runs are deterministic.
pub trait Key: Clone + Eq + Hash + Ord + Debug + Send + 'static {}
impl<T: Clone + Eq + Hash + Ord + Debug + Send + 'static> Key for T {}

/// Requirements on buffer values.
pub trait Value: Clone + Debug + Send + 'static {}
impl<T: Clone + Debug + Send + 'static> Value for T {}
