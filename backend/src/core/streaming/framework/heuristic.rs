//! Eviction heuristics.
//!
//! A heuristic `H = (P_1, ..., P_m, h, u)` has private buffers, a selection function `h` that picks
//! the key to evict from the full buffer it serves, and an update `u` that changes its private
//! buffers after every insertion, eviction and deletion of that buffer. Here, `select` is `h`, and
//! `on_insert`, `on_evict` and `on_delete` are `u`.
//!
//! A heuristic sees the keys of the buffer it serves and, if the buffer provides them, the object
//! type and last activity of each value ([`Lifecycle`]). Values are otherwise opaque, so the same
//! heuristic serves buffers of any value type.

use rustc_hash::FxHashMap;

use super::Key;
use super::buffer::{BufferStats, BufferStatus};
use crate::core::streaming::symbols::{Act, ObjType};

/// The object type and last activity of a buffered value, for heuristics that estimate lifecycles.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Lifecycle {
    pub object_type: ObjType,
    pub activity: Act,
}

/// Values that carry an object type and a last activity.
pub trait HasLifecycle {
    fn lifecycle(&self) -> Lifecycle;
}

/// Read access to the content of the buffer a heuristic serves.
///
/// Keys are addressed by index `0..len()`; the order is deterministic but otherwise meaningless.
pub trait ContentView<K> {
    fn len(&self) -> usize;
    fn contains(&self, key: &K) -> bool;
    fn key_at(&self, index: usize) -> &K;
    /// The lifecycle of the value at `index`, if the buffer provides lifecycles.
    fn lifecycle_at(&self, index: usize) -> Option<Lifecycle>;
}

/// An eviction heuristic for one buffer.
pub trait Heuristic<K: Key>: Send {
    /// The registered name of the heuristic.
    fn name(&self) -> &'static str;

    /// `h`: the key to evict from the full, nonempty buffer. It must be a buffered key.
    fn select(&mut self, content: &dyn ContentView<K>, position: u64) -> K;

    /// `u` after `key` was inserted (or overwritten) at `position`.
    fn on_insert(&mut self, _key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {}

    /// `u` after `key` was evicted at `position`.
    fn on_evict(&mut self, _key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {}

    /// `u` after `key` was deleted by the algorithm. By default handled like an eviction.
    fn on_delete(&mut self, key: &K, lifecycle: Option<Lifecycle>, position: u64) {
        self.on_evict(key, lifecycle, position);
    }

    /// The private buffers, for memory accounting and monitoring.
    fn private_buffers(&self) -> Vec<BufferStatus> {
        Vec::new()
    }
}

/// Statistics per buffered key, kept by a heuristic.
///
/// Its keys are always the keys of the buffer the heuristic serves, so it has the same capacity
/// and never evicts. Exceeding the capacity is a bug in the heuristic and panics.
#[derive(Debug, Clone)]
pub struct PrivateMap<K: Key, S> {
    name: &'static str,
    capacity: Option<usize>,
    entries: FxHashMap<K, S>,
}

impl<K: Key, S> PrivateMap<K, S> {
    pub fn new(name: &'static str, capacity: Option<usize>) -> Self {
        Self {
            name,
            capacity,
            entries: FxHashMap::default(),
        }
    }

    pub fn get(&self, key: &K) -> Option<&S> {
        self.entries.get(key)
    }

    pub fn contains(&self, key: &K) -> bool {
        self.entries.contains_key(key)
    }

    /// Sets the statistics of `key` and returns the previous ones.
    pub fn set(&mut self, key: K, stats: S) -> Option<S> {
        if !self.entries.contains_key(&key) {
            if let Some(capacity) = self.capacity {
                assert!(
                    self.entries.len() < capacity,
                    "private buffer {} exceeds its capacity {capacity}",
                    self.name
                );
            }
        }
        self.entries.insert(key, stats)
    }

    pub fn remove(&mut self, key: &K) -> Option<S> {
        self.entries.remove(key)
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn iter(&self) -> impl Iterator<Item = (&K, &S)> {
        self.entries.iter()
    }

    pub fn status(&self) -> BufferStatus {
        BufferStatus {
            name: self.name.to_string(),
            capacity: self.capacity,
            size: self.entries.len(),
            heuristic: None,
            stats: BufferStats::default(),
            private: Vec::new(),
        }
    }
}
