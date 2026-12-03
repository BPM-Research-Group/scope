use super::ranked::Ranked;
use crate::core::streaming::framework::{BufferStatus, ContentView, Heuristic, Key, Lifecycle};

/// Evicts the key that entered the buffer first: argmin of the position of its first insertion.
pub struct Fifo<K: Key> {
    first: Ranked<K, u64>,
}

impl<K: Key> Fifo<K> {
    pub const NAME: &'static str = "fifo";

    pub fn new(capacity: Option<usize>) -> Self {
        Self {
            first: Ranked::new("first", capacity),
        }
    }
}

impl<K: Key> Heuristic<K> for Fifo<K> {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn select(&mut self, _content: &dyn ContentView<K>, _position: u64) -> K {
        self.first.least()
    }

    fn on_insert(&mut self, key: &K, _lifecycle: Option<Lifecycle>, position: u64) {
        if self.first.get(key).is_none() {
            self.first.set(key.clone(), position);
        }
    }

    fn on_evict(&mut self, key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {
        self.first.remove(key);
    }

    fn private_buffers(&self) -> Vec<BufferStatus> {
        vec![self.first.status()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::{Buffer, Clock, Memory};

    #[test]
    fn evicts_the_first_inserted_key_even_if_used_again() {
        let clock = Clock::new();
        let mut b = Buffer::new(
            "b",
            Some(2),
            Box::new(Fifo::new(Some(2))),
            clock.clone(),
            None,
        );
        clock.advance();
        b.ins("x", ());
        clock.advance();
        b.ins("y", ());
        clock.advance();
        b.ins("x", ()); // does not refresh x
        clock.advance();
        assert_eq!(b.ins("z", ()), Some(("x", ())));
        assert_eq!(b.memory(), Memory::Bounded(4));
    }

    #[test]
    fn ties_go_to_the_least_key() {
        let clock = Clock::new();
        let mut b = Buffer::new(
            "b",
            Some(2),
            Box::new(Fifo::new(Some(2))),
            clock.clone(),
            None,
        );
        clock.advance();
        b.ins(7, ());
        b.ins(3, ());
        clock.advance();
        assert_eq!(b.ins(9, ()), Some((3, ())));
    }
}
