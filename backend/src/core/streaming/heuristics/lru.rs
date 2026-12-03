use super::ranked::Ranked;
use crate::core::streaming::framework::{BufferStatus, ContentView, Heuristic, Key, Lifecycle};

/// Evicts the key whose last insertion is the oldest: argmin of the position of its last
/// insertion.
pub struct Lru<K: Key> {
    last: Ranked<K, u64>,
}

impl<K: Key> Lru<K> {
    pub const NAME: &'static str = "lru";

    pub fn new(capacity: Option<usize>) -> Self {
        Self {
            last: Ranked::new("last", capacity),
        }
    }

    /// The position of the last insertion of a buffered key.
    pub fn last_insertion(&self, key: &K) -> Option<u64> {
        self.last.get(key)
    }
}

impl<K: Key> Heuristic<K> for Lru<K> {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn select(&mut self, _content: &dyn ContentView<K>, _position: u64) -> K {
        self.last.least()
    }

    fn on_insert(&mut self, key: &K, _lifecycle: Option<Lifecycle>, position: u64) {
        self.last.set(key.clone(), position);
    }

    fn on_evict(&mut self, key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {
        self.last.remove(key);
    }

    fn private_buffers(&self) -> Vec<BufferStatus> {
        vec![self.last.status()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::{Buffer, Clock};

    #[test]
    fn evicts_the_least_recently_inserted_key() {
        let clock = Clock::new();
        let mut b = Buffer::new(
            "b",
            Some(2),
            Box::new(Lru::new(Some(2))),
            clock.clone(),
            None,
        );
        clock.advance();
        b.ins("x", ());
        clock.advance();
        b.ins("y", ());
        clock.advance();
        b.ins("x", ()); // refreshes x
        clock.advance();
        assert_eq!(b.ins("z", ()), Some(("y", ())));
    }

    #[test]
    fn deleted_keys_are_forgotten() {
        let clock = Clock::new();
        let mut b = Buffer::new(
            "b",
            Some(2),
            Box::new(Lru::new(Some(2))),
            clock.clone(),
            None,
        );
        clock.advance();
        b.ins(1, ());
        b.ins(2, ());
        b.delete(&1);
        clock.advance();
        b.ins(3, ());
        clock.advance();
        assert_eq!(b.ins(4, ()), Some((2, ())));
    }
}
