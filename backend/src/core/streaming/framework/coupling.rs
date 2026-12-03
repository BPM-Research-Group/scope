//! Coupled removal: keeping buffers consistent after evictions.
//!
//! When `ins` evicts an entry from a buffer `B1`, the entry is returned to the algorithm. An
//! algorithm that wants its buffers to stay consistent (the buffer synchronisation of Liss et al.)
//! deletes the entries of the same objects, object types, ... from other buffers.
//!
//! Buffers rarely share their keys: an object buffer is keyed by object, a divergence index by
//! `(activity, object type, hash)`. Coupling therefore goes through **members**: each coupled
//! buffer maps every entry to the members it belongs to (its object, its object types, ...), via
//! a function given to [`Buffer::index_members`]. After the evictions of an item,
//! [`Coupling::sync`] takes every member that left a buffer by eviction (no entry of that buffer
//! belongs to it any more) and deletes all entries of that member from the buffers the rules
//! name. Deletions do not trigger further synchronisation.
//!
//! The member index holds the buffered keys again, so it does not add to the memory bound.

use rustc_hash::{FxHashMap, FxHashSet};

use super::{Buffer, Key, Value};
use crate::core::streaming::symbols::{Act, Obj, ObjType};

/// What an entry of a coupled buffer belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Member {
    Obj(Obj),
    ObjType(ObjType),
    Act(Act),
    /// Anything else an algorithm couples by, e.g. a hash.
    Custom(u64),
}

/// Writes the members of an entry `(key, value)` to the output.
pub type Members<K, V> = fn(&K, &V, &mut Vec<Member>);

/// The members of the buffered entries, and the members that left the buffer by eviction since
/// the last synchronisation.
pub(super) struct MemberIndex<K: Key, V> {
    members: Members<K, V>,
    keys: FxHashMap<Member, FxHashSet<K>>,
    departed: FxHashSet<Member>,
    scratch: Vec<Member>,
}

impl<K: Key, V> MemberIndex<K, V> {
    pub(super) fn new(members: Members<K, V>) -> Self {
        Self {
            members,
            keys: FxHashMap::default(),
            departed: FxHashSet::default(),
            scratch: Vec::new(),
        }
    }

    pub(super) fn add(&mut self, key: &K, value: &V) {
        self.scratch.clear();
        (self.members)(key, value, &mut self.scratch);
        for member in self.scratch.drain(..) {
            self.keys.entry(member).or_default().insert(key.clone());
        }
    }

    /// Removes an entry; if it was evicted, records the members that have no entry left.
    pub(super) fn remove(&mut self, key: &K, value: &V, evicted: bool) {
        self.scratch.clear();
        (self.members)(key, value, &mut self.scratch);
        for member in self.scratch.drain(..) {
            let Some(keys) = self.keys.get_mut(&member) else {
                continue;
            };
            keys.remove(key);
            if keys.is_empty() {
                self.keys.remove(&member);
                if evicted {
                    self.departed.insert(member);
                }
            }
        }
    }

    pub(super) fn contains(&self, member: &Member) -> bool {
        self.keys.contains_key(member)
    }

    /// The keys of a member, in key order.
    pub(super) fn keys_of(&self, member: &Member) -> Vec<K> {
        let mut keys: Vec<K> = self
            .keys
            .get(member)
            .map(|keys| keys.iter().cloned().collect())
            .unwrap_or_default();
        keys.sort();
        keys
    }

    /// The departed members that are still absent, in member order; clears the record.
    pub(super) fn take_departed(&mut self) -> Vec<Member> {
        let mut departed: Vec<Member> = self
            .departed
            .drain()
            .filter(|member| !self.keys.contains_key(member))
            .collect();
        departed.sort();
        departed
    }
}

/// A buffer with a member index, as [`Coupling::sync`] sees it.
pub trait CoupledBuffer {
    fn name(&self) -> &str;
    /// Members that left the buffer by eviction since the last call and are still absent.
    fn take_departed(&mut self) -> Vec<Member>;
    /// Deletes every entry of `member` and returns how many were deleted.
    fn delete_member(&mut self, member: &Member) -> usize;
}

impl<K: Key, V: Value> CoupledBuffer for Buffer<K, V> {
    fn name(&self) -> &str {
        Buffer::name(self)
    }

    fn take_departed(&mut self) -> Vec<Member> {
        self.departed_members()
    }

    fn delete_member(&mut self, member: &Member) -> usize {
        Buffer::delete_member(self, member)
    }
}

/// Rules "when a member leaves buffer `from` by eviction, delete its entries from `to`".
#[derive(Clone, Debug, Default)]
pub struct Coupling {
    rules: Vec<(String, String)>,
}

impl Coupling {
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds the rule `from → to` (by full buffer name, e.g. from `Buffer::name`).
    pub fn rule(mut self, from: &str, to: &str) -> Self {
        self.rules.push((from.to_string(), to.to_string()));
        self
    }

    /// Couples every pair of the given buffers in both directions.
    pub fn all(names: &[&str]) -> Self {
        let mut coupling = Self::new();
        for from in names {
            for to in names {
                if from != to {
                    coupling = coupling.rule(from, to);
                }
            }
        }
        coupling
    }

    /// Applies the rules after the evictions of an item. Every buffer a rule names must be passed,
    /// and every passed buffer must have a member index.
    ///
    /// Returns the number of deleted entries.
    pub fn sync(&self, buffers: &mut [&mut dyn CoupledBuffer]) -> usize {
        let index_of = |buffers: &[&mut dyn CoupledBuffer], name: &str| {
            buffers
                .iter()
                .position(|b| b.name() == name)
                .unwrap_or_else(|| panic!("coupling: buffer {name} was not passed to sync"))
        };
        let departed: Vec<Vec<Member>> = buffers.iter_mut().map(|b| b.take_departed()).collect();
        let mut deleted = 0;
        for (from, to) in &self.rules {
            let source = index_of(buffers, from);
            let target = index_of(buffers, to);
            for member in &departed[source] {
                deleted += buffers[target].delete_member(member);
            }
        }
        deleted
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::{Clock, HeuristicConfig};
    use crate::core::streaming::heuristics;

    fn buffer<K: Key, V: Value>(name: &str, capacity: usize, clock: &Clock) -> Buffer<K, V> {
        let heuristic = heuristics::make(
            &HeuristicConfig::named("fifo"),
            Some(capacity),
            clock,
            false,
        );
        Buffer::new(
            name,
            Some(capacity),
            heuristic.unwrap(),
            clock.clone(),
            None,
        )
    }

    /// Objects with their last activity, and arcs (a, b, object) of the objects.
    fn setup() -> (Clock, Buffer<Obj, Act>, Buffer<(Act, Act, Obj), u32>) {
        let clock = Clock::new();
        let mut objects: Buffer<Obj, Act> = buffer("objects", 2, &clock);
        objects.index_members(|o, _, out| out.push(Member::Obj(*o)));
        let mut arcs: Buffer<(Act, Act, Obj), u32> = buffer("arcs", 10, &clock);
        arcs.index_members(|(_, _, o), _, out| out.push(Member::Obj(*o)));
        (clock, objects, arcs)
    }

    #[test]
    fn evicted_members_are_deleted_from_coupled_buffers_with_other_keys() {
        let (clock, mut objects, mut arcs) = setup();
        let coupling = Coupling::new().rule("objects", "arcs");
        clock.advance();
        objects.ins(Obj(1), Act(0));
        arcs.ins((Act(0), Act(1), Obj(1)), 1);
        arcs.ins((Act(1), Act(2), Obj(1)), 1);
        objects.ins(Obj(2), Act(0));
        arcs.ins((Act(0), Act(1), Obj(2)), 1);
        clock.advance();
        assert_eq!(objects.ins(Obj(3), Act(0)), Some((Obj(1), Act(0))));
        assert_eq!(coupling.sync(&mut [&mut objects, &mut arcs]), 2);
        assert_eq!(arcs.len(), 1);
        assert_eq!(arcs.stats().deletions, 2);
        // Nothing left to synchronise.
        assert_eq!(coupling.sync(&mut [&mut objects, &mut arcs]), 0);
    }

    #[test]
    fn members_that_return_before_sync_are_kept() {
        let (clock, mut objects, mut arcs) = setup();
        let coupling = Coupling::all(&["objects", "arcs"]);
        clock.advance();
        objects.ins(Obj(1), Act(0));
        objects.ins(Obj(2), Act(0));
        arcs.ins((Act(0), Act(1), Obj(1)), 1);
        clock.advance();
        objects.ins(Obj(3), Act(0)); // evicts o1
        objects.ins(Obj(1), Act(1)); // o1 is back, evicts o2
        assert_eq!(coupling.sync(&mut [&mut objects, &mut arcs]), 0);
        assert_eq!(arcs.len(), 1);
    }

    #[test]
    fn deletions_do_not_cascade() {
        let (clock, mut objects, mut arcs) = setup();
        let coupling = Coupling::all(&["objects", "arcs"]);
        clock.advance();
        objects.ins(Obj(1), Act(0));
        arcs.ins((Act(0), Act(1), Obj(1)), 1);
        objects.delete(&Obj(1));
        assert_eq!(coupling.sync(&mut [&mut objects, &mut arcs]), 0);
        assert_eq!(arcs.len(), 1);
    }
}
