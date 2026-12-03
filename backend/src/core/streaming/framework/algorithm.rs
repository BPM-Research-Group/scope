//! Online buffer algorithms.
//!
//! An online buffer algorithm `A = (B_1, ..., B_n, upd, emit)` has buffers and two functions:
//! `update` processes an item by finitely many `ins` and `del` on its buffers (and handles the
//! evictions `ins` returns), and `emit` computes the current model from the buffers.
//!
//! An algorithm creates its buffers in [`OnlineBufferAlgorithm::build`] from a [`BuildContext`],
//! which applies the configured capacity and heuristic of each buffer. Reusable parts (an object
//! buffer, directly-follows counters, ...) are plain structs that create their buffers from the
//! same context inside a [`BuildContext::scope`], so their buffers are named `scope.buffer`.

use std::collections::{BTreeMap, BTreeSet};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use super::heuristic::{HasLifecycle, Lifecycle};
use super::model::ModelKind;
use super::{Buffer, BufferConfig, BufferStatus, Clock, ConfigError, HeuristicConfig, Key, Value};
use crate::core::streaming::heuristics;
use crate::core::streaming::stream::{StreamItem, StreamOptions};
use crate::core::streaming::symbols::Symbols;

/// A buffer an algorithm declares.
#[derive(Clone, Debug)]
pub struct BufferSpec {
    /// The name, unique within its scope.
    pub name: &'static str,
    /// What the buffer stores and how the algorithm uses it.
    pub description: &'static str,
    /// Description of the keys.
    pub key: &'static str,
    /// Description of the values.
    pub value: &'static str,
    /// The capacity used when a run does not configure the buffer.
    pub default_capacity: usize,
    /// Whether `emit` reads the buffer, so that every eviction from it loses part of the model.
    pub holds_model: bool,
}

impl BufferSpec {
    pub const fn new(name: &'static str, description: &'static str) -> Self {
        Self {
            name,
            description,
            key: "",
            value: "",
            default_capacity: 1000,
            holds_model: false,
        }
    }

    pub const fn entries(mut self, key: &'static str, value: &'static str) -> Self {
        self.key = key;
        self.value = value;
        self
    }

    pub const fn capacity(mut self, default_capacity: usize) -> Self {
        self.default_capacity = default_capacity;
        self
    }

    pub const fn holds_model(mut self) -> Self {
        self.holds_model = true;
        self
    }
}

/// A buffer as the catalog describes it, with its full (scoped) name.
#[derive(Clone, Debug, Serialize)]
pub struct BufferInfo {
    pub name: String,
    pub description: &'static str,
    pub key: &'static str,
    pub value: &'static str,
    pub default_capacity: usize,
    pub holds_model: bool,
    /// Whether the values provide lifecycles, as the lifecycle heuristic requires.
    pub lifecycle: bool,
}

/// How the buffers of a run are created.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BuildOptions {
    /// Capacity and heuristic per buffer (full name). Missing buffers use their default capacity
    /// and FIFO.
    #[serde(default)]
    pub buffers: BTreeMap<String, BufferConfig>,
    /// Create every buffer without a capacity: the unbounded reference run.
    #[serde(default)]
    pub unbounded: bool,
    /// Count premature evictions in every buffer (memory outside the bound, for evaluation).
    #[serde(default)]
    pub track_premature: bool,
}

/// Creates the buffers of an algorithm from the configuration.
pub struct BuildContext<'a> {
    options: &'a BuildOptions,
    clock: Clock,
    scope: Vec<&'static str>,
    created: Vec<BufferInfo>,
}

fn lifecycle_of<V: HasLifecycle>(value: &V) -> Lifecycle {
    value.lifecycle()
}

impl<'a> BuildContext<'a> {
    pub fn new(options: &'a BuildOptions, clock: Clock) -> Self {
        Self {
            options,
            clock,
            scope: Vec::new(),
            created: Vec::new(),
        }
    }

    /// The clock of the run, for algorithms that need the current position themselves.
    pub fn clock(&self) -> Clock {
        self.clock.clone()
    }

    /// Creates a buffer as configured.
    pub fn buffer<K: Key, V: Value>(
        &mut self,
        spec: BufferSpec,
    ) -> Result<Buffer<K, V>, ConfigError> {
        self.create(spec, None)
    }

    /// Creates a buffer whose values provide lifecycles, so it can use the lifecycle heuristic.
    pub fn lifecycle_buffer<K: Key, V: Value + HasLifecycle>(
        &mut self,
        spec: BufferSpec,
    ) -> Result<Buffer<K, V>, ConfigError> {
        self.create(spec, Some(lifecycle_of::<V>))
    }

    /// Runs `build` with buffer names prefixed by `name.`.
    pub fn scope<T>(&mut self, name: &'static str, build: impl FnOnce(&mut Self) -> T) -> T {
        self.scope.push(name);
        let result = build(self);
        self.scope.pop();
        result
    }

    fn create<K: Key, V: Value>(
        &mut self,
        spec: BufferSpec,
        lifecycle: Option<fn(&V) -> Lifecycle>,
    ) -> Result<Buffer<K, V>, ConfigError> {
        let mut name = self.scope.join(".");
        if !name.is_empty() {
            name.push('.');
        }
        name.push_str(spec.name);
        if self.created.iter().any(|info| info.name == name) {
            return Err(ConfigError(format!("buffer {name} is declared twice")));
        }
        let config = self.options.buffers.get(&name).cloned().unwrap_or_else(|| {
            BufferConfig::new(spec.default_capacity, HeuristicConfig::default())
        });
        if config.capacity == 0 {
            return Err(ConfigError(format!(
                "buffer {name}: the capacity must be at least 1"
            )));
        }
        let capacity = (!self.options.unbounded).then_some(config.capacity);
        let heuristic = heuristics::make::<K>(
            &config.heuristic,
            capacity,
            &self.clock,
            lifecycle.is_some(),
        )
        .map_err(|e| ConfigError(format!("buffer {name}: {e}")))?;
        let mut buffer = Buffer::new(
            name.clone(),
            capacity,
            heuristic,
            self.clock.clone(),
            lifecycle,
        );
        if self.options.track_premature {
            buffer.track_premature();
        }
        self.created.push(BufferInfo {
            name,
            description: spec.description,
            key: spec.key,
            value: spec.value,
            default_capacity: spec.default_capacity,
            holds_model: spec.holds_model,
            lifecycle: lifecycle.is_some(),
        });
        Ok(buffer)
    }

    /// The created buffers. Fails if the options configure a buffer the algorithm does not have.
    pub fn finish(self) -> Result<Vec<BufferInfo>, ConfigError> {
        let known: BTreeSet<&str> = self.created.iter().map(|info| info.name.as_str()).collect();
        let unknown: Vec<&str> = self
            .options
            .buffers
            .keys()
            .map(String::as_str)
            .filter(|name| !known.contains(name))
            .collect();
        if !unknown.is_empty() {
            return Err(ConfigError(format!(
                "unknown buffers: {}",
                unknown.join(", ")
            )));
        }
        Ok(self.created)
    }
}

/// An online algorithm whose memory is bounded by the capacities of its buffers.
pub trait OnlineBufferAlgorithm: Sized + Send + 'static {
    /// Parameters of the algorithm (not of its buffers).
    type Params: Serialize + DeserializeOwned + Default;
    /// The emitted model: a model type of `crate::models`.
    type Model: Serialize;

    /// The registered key.
    const KEY: &'static str;
    const LABEL: &'static str;
    const DESCRIPTION: &'static str;
    /// The kind of the emitted model.
    const MODEL: ModelKind;
    /// The item kinds the algorithm uses; replays include these by default.
    const STREAM: StreamOptions = StreamOptions::EVENTS;

    /// Creates the algorithm with empty buffers.
    fn build(ctx: &mut BuildContext<'_>, params: Self::Params) -> Result<Self, ConfigError>;

    /// `upd`: processes an item, changing the buffers only with `ins` and `del`.
    fn update(&mut self, item: &StreamItem);

    /// `emit`: the current model, computed from the buffers. Buffers hold interned ids; `symbols`
    /// resolves them to names.
    fn emit(&self, symbols: &Symbols) -> Self::Model;

    /// The status of every buffer (including those of its parts).
    fn buffers(&self) -> Vec<BufferStatus>;
}
