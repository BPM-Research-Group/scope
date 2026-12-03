//! Buffers.
//!
//! `ins(b, k, v)` sets `k` to `v`. If `k` is new and the buffer is full, the heuristic selects a
//! buffered key `x`, `x` is evicted, and `(x, b(x))` is returned to the algorithm. `del(b, k)`
//! removes `k`. Every insertion, eviction and deletion is passed to the heuristic's update.

use std::iter::Sum;
use std::ops::Add;

use indexmap::IndexMap;
use rustc_hash::{FxBuildHasher, FxHashSet};
use serde::Serialize;

use super::coupling::{Member, MemberIndex, Members};
use super::heuristic::{ContentView, Heuristic, Lifecycle};
use super::{Clock, Key, Value};

/// The memory of a buffer, heuristic or algorithm: the sum of capacities, or unbounded for the
/// unbounded reference run.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Memory {
    Bounded(usize),
    Unbounded,
}

impl Memory {
    pub fn of(capacity: Option<usize>) -> Self {
        capacity.map_or(Memory::Unbounded, Memory::Bounded)
    }
}

impl Add for Memory {
    type Output = Memory;
    fn add(self, other: Memory) -> Memory {
        match (self, other) {
            (Memory::Bounded(a), Memory::Bounded(b)) => Memory::Bounded(a + b),
            _ => Memory::Unbounded,
        }
    }
}

impl Sum for Memory {
    fn sum<I: Iterator<Item = Memory>>(iter: I) -> Memory {
        iter.fold(Memory::Bounded(0), Add::add)
    }
}

/// Counts of one buffer over a run.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct BufferStats {
    pub insertions: u64,
    pub evictions: u64,
    pub deletions: u64,
    /// Evictions whose key was inserted again later, if tracking is enabled. Tracking keeps every
    /// evicted key, so it is an evaluation tool outside the memory bound.
    pub premature: Option<u64>,
    /// The largest number of keys at any time.
    pub peak: usize,
}

/// A snapshot of a buffer and the private buffers of its heuristic.
#[derive(Clone, Debug, Serialize)]
pub struct BufferStatus {
    pub name: String,
    pub capacity: Option<usize>,
    pub size: usize,
    /// The heuristic serving the buffer; `None` for statistics a heuristic keeps per buffered key.
    pub heuristic: Option<String>,
    pub stats: BufferStats,
    pub private: Vec<BufferStatus>,
}

impl BufferStatus {
    /// The capacity of this buffer and of all private buffers below it.
    pub fn memory(&self) -> Memory {
        Memory::of(self.capacity) + self.private.iter().map(BufferStatus::memory).sum()
    }
}

type FxIndexMap<K, V> = IndexMap<K, V, FxBuildHasher>;

/// A buffer with a capacity and an eviction heuristic.
pub struct Buffer<K: Key, V: Value> {
    name: String,
    capacity: Option<usize>,
    heuristic: Box<dyn Heuristic<K>>,
    clock: Clock,
    content: FxIndexMap<K, V>,
    lifecycle: Option<fn(&V) -> Lifecycle>,
    stats: BufferStats,
    evicted: Option<FxHashSet<K>>,
    members: Option<MemberIndex<K, V>>,
}

impl<K: Key, V: Value> Buffer<K, V> {
    /// Creates an empty buffer.
    ///
    /// `capacity` is `None` only for the unbounded reference run, which never evicts.
    /// `lifecycle` gives heuristics the object type and last activity of a value.
    pub fn new(
        name: impl Into<String>,
        capacity: Option<usize>,
        heuristic: Box<dyn Heuristic<K>>,
        clock: Clock,
        lifecycle: Option<fn(&V) -> Lifecycle>,
    ) -> Self {
        let name = name.into();
        assert!(
            capacity != Some(0),
            "buffer {name}: the capacity must be at least 1"
        );
        Self {
            name,
            capacity,
            heuristic,
            clock,
            content: FxIndexMap::default(),
            lifecycle,
            stats: BufferStats::default(),
            evicted: None,
            members: None,
        }
    }

    /// Counts premature evictions from now on (keys evicted and inserted again later).
    pub fn track_premature(&mut self) {
        self.evicted.get_or_insert_with(FxHashSet::default);
        self.stats.premature.get_or_insert(0);
    }

    /// Maps every entry to the members it belongs to, so the buffer can be coupled with others
    /// (see [`Coupling`](super::Coupling)).
    pub fn index_members(&mut self, members: Members<K, V>) {
        let mut index = MemberIndex::new(members);
        for (key, value) in &self.content {
            index.add(key, value);
        }
        self.members = Some(index);
    }

    // Reading

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn capacity(&self) -> Option<usize> {
        self.capacity
    }

    pub fn len(&self) -> usize {
        self.content.len()
    }

    pub fn is_empty(&self) -> bool {
        self.content.is_empty()
    }

    pub fn is_full(&self) -> bool {
        self.capacity.is_some_and(|c| self.content.len() >= c)
    }

    pub fn contains_key(&self, key: &K) -> bool {
        self.content.contains_key(key)
    }

    pub fn get(&self, key: &K) -> Option<&V> {
        self.content.get(key)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&K, &V)> {
        self.content.iter()
    }

    pub fn keys(&self) -> impl Iterator<Item = &K> {
        self.content.keys()
    }

    pub fn values(&self) -> impl Iterator<Item = &V> {
        self.content.values()
    }

    pub fn stats(&self) -> BufferStats {
        self.stats
    }

    pub fn status(&self) -> BufferStatus {
        BufferStatus {
            name: self.name.clone(),
            capacity: self.capacity,
            size: self.content.len(),
            heuristic: Some(self.heuristic.name().to_string()),
            stats: self.stats,
            private: self.heuristic.private_buffers(),
        }
    }

    pub fn memory(&self) -> Memory {
        self.status().memory()
    }

    // Writing

    /// `ins(b, key, value)`: sets `key` to `value`, evicting the key the heuristic selects if
    /// `key` is new and the buffer is full.
    ///
    /// Returns the evicted entry, if any.
    ///
    /// # Panics
    /// If the heuristic selects a key that is not buffered.
    pub fn ins(&mut self, key: K, value: V) -> Option<(K, V)> {
        let position = self.clock.position();
        let is_new = !self.content.contains_key(&key);
        let mut evicted = None;
        if is_new && self.is_full() {
            let view = View {
                content: &self.content,
                lifecycle: self.lifecycle,
            };
            let victim = self.heuristic.select(&view, position);
            let (victim, old) = self.content.swap_remove_entry(&victim).unwrap_or_else(|| {
                panic!(
                    "buffer {}: heuristic {} selected {victim:?}, which is not buffered",
                    self.name,
                    self.heuristic.name()
                )
            });
            self.heuristic
                .on_evict(&victim, self.lifecycle.map(|f| f(&old)), position);
            if let Some(index) = &mut self.members {
                index.remove(&victim, &old, true);
            }
            self.stats.evictions += 1;
            if let Some(keys) = &mut self.evicted {
                keys.insert(victim.clone());
            }
            evicted = Some((victim, old));
        }
        if is_new {
            if let Some(keys) = &mut self.evicted {
                if keys.remove(&key) {
                    *self.stats.premature.get_or_insert(0) += 1;
                }
            }
        }
        if let Some(index) = &mut self.members {
            if let Some(old) = self.content.get(&key) {
                index.remove(&key, old, false);
            }
            index.add(&key, &value);
        }
        let lifecycle = self.lifecycle.map(|f| f(&value));
        self.content.insert(key.clone(), value);
        self.heuristic.on_insert(&key, lifecycle, position);
        self.stats.insertions += 1;
        self.stats.peak = self.stats.peak.max(self.content.len());
        evicted
    }

    /// `del(b, key)`: removes `key` if it is buffered and returns its value.
    pub fn delete(&mut self, key: &K) -> Option<V> {
        let position = self.clock.position();
        let (key, value) = self.content.swap_remove_entry(key)?;
        if let Some(index) = &mut self.members {
            index.remove(&key, &value, false);
        }
        self.heuristic
            .on_delete(&key, self.lifecycle.map(|f| f(&value)), position);
        self.stats.deletions += 1;
        Some(value)
    }

    // Coupling

    /// Whether an entry belongs to `member`.
    ///
    /// # Panics
    /// If the buffer has no member index.
    pub fn has_member(&self, member: &Member) -> bool {
        self.member_index().contains(member)
    }

    /// Deletes every entry of `member` (in key order) and returns how many were deleted.
    ///
    /// # Panics
    /// If the buffer has no member index.
    pub fn delete_member(&mut self, member: &Member) -> usize {
        let keys = self.member_index().keys_of(member);
        for key in &keys {
            self.delete(key);
        }
        keys.len()
    }

    pub(super) fn departed_members(&mut self) -> Vec<Member> {
        self.members
            .as_mut()
            .unwrap_or_else(|| panic!("buffer {} has no member index", self.name))
            .take_departed()
    }

    fn member_index(&self) -> &MemberIndex<K, V> {
        self.members
            .as_ref()
            .unwrap_or_else(|| panic!("buffer {} has no member index", self.name))
    }
}

impl<K: Key, V: Value> std::fmt::Debug for Buffer<K, V> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Buffer({}, {}/{:?}, {})",
            self.name,
            self.content.len(),
            self.capacity,
            self.heuristic.name()
        )
    }
}

struct View<'a, K, V> {
    content: &'a FxIndexMap<K, V>,
    lifecycle: Option<fn(&V) -> Lifecycle>,
}

impl<K: Key, V> ContentView<K> for View<'_, K, V> {
    fn len(&self) -> usize {
        self.content.len()
    }

    fn contains(&self, key: &K) -> bool {
        self.content.contains_key(key)
    }

    fn key_at(&self, index: usize) -> &K {
        self.content.get_index(index).expect("index out of range").0
    }

    fn lifecycle_at(&self, index: usize) -> Option<Lifecycle> {
        let f = self.lifecycle?;
        Some(f(self.content.get_index(index)?.1))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Evicts the least key in the key order.
    pub(crate) struct Least;

    impl<K: Key> Heuristic<K> for Least {
        fn name(&self) -> &'static str {
            "least"
        }

        fn select(&mut self, content: &dyn ContentView<K>, _position: u64) -> K {
            (0..content.len())
                .map(|i| content.key_at(i))
                .min()
                .unwrap()
                .clone()
        }
    }

    fn buffer(capacity: Option<usize>) -> Buffer<u32, &'static str> {
        Buffer::new("b", capacity, Box::new(Least), Clock::new(), None)
    }

    #[test]
    fn insert_into_full_buffer_evicts_and_returns_the_entry() {
        let mut b = buffer(Some(2));
        assert_eq!(b.ins(3, "c"), None);
        assert_eq!(b.ins(1, "a"), None);
        assert_eq!(b.ins(2, "b"), Some((1, "a")));
        assert_eq!(b.len(), 2);
        assert!(b.contains_key(&2) && b.contains_key(&3));
    }

    #[test]
    fn overwriting_a_buffered_key_never_evicts() {
        let mut b = buffer(Some(2));
        b.ins(1, "a");
        b.ins(2, "b");
        assert_eq!(b.ins(2, "B"), None);
        assert_eq!(b.get(&2), Some(&"B"));
        assert_eq!(b.stats().insertions, 3);
    }

    #[test]
    fn unbounded_buffer_never_evicts() {
        let mut b = buffer(None);
        for k in 0..100 {
            assert_eq!(b.ins(k, "x"), None);
        }
        assert_eq!(b.memory(), Memory::Unbounded);
    }

    #[test]
    fn premature_evictions_are_counted() {
        let mut b = buffer(Some(1));
        b.track_premature();
        b.ins(1, "a");
        b.ins(2, "b"); // evicts 1
        b.ins(1, "a"); // 1 again: premature; evicts 2
        b.ins(3, "c"); // evicts 1
        let stats = b.stats();
        assert_eq!(stats.evictions, 3);
        assert_eq!(stats.premature, Some(1));
        assert_eq!(stats.peak, 1);
    }

    #[test]
    fn delete_removes_without_eviction() {
        let mut b = buffer(Some(2));
        b.ins(1, "a");
        assert_eq!(b.delete(&1), Some("a"));
        assert_eq!(b.delete(&1), None);
        let stats = b.stats();
        assert_eq!((stats.deletions, stats.evictions), (1, 0));
    }
}
