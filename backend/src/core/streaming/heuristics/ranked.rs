use std::collections::BTreeSet;

use crate::core::streaming::framework::{BufferStatus, Key, PrivateMap};

/// A private statistic per buffered key, ordered so that the key with the least statistic (ties:
/// the least key) is found in O(log c).
///
/// The ordered index holds the same keys as the private map, so only the map counts towards the
/// memory.
#[derive(Debug)]
pub(super) struct Ranked<K: Key, S: Ord + Copy> {
    stats: PrivateMap<K, S>,
    order: BTreeSet<(S, K)>,
}

impl<K: Key, S: Ord + Copy> Ranked<K, S> {
    pub(super) fn new(name: &'static str, capacity: Option<usize>) -> Self {
        Self {
            stats: PrivateMap::new(name, capacity),
            order: BTreeSet::new(),
        }
    }

    pub(super) fn get(&self, key: &K) -> Option<S> {
        self.stats.get(key).copied()
    }

    pub(super) fn set(&mut self, key: K, stat: S) {
        if let Some(old) = self.stats.set(key.clone(), stat) {
            self.order.remove(&(old, key.clone()));
        }
        self.order.insert((stat, key));
    }

    pub(super) fn remove(&mut self, key: &K) {
        if let Some(old) = self.stats.remove(key) {
            self.order.remove(&(old, key.clone()));
        }
    }

    /// The key with the least statistic; ties go to the least key.
    pub(super) fn least(&self) -> K {
        self.order
            .first()
            .expect("select on an empty buffer")
            .1
            .clone()
    }

    pub(super) fn status(&self) -> BufferStatus {
        self.stats.status()
    }
}
