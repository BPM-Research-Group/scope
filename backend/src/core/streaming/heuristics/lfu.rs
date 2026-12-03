use super::ranked::Ranked;
use crate::core::streaming::framework::{BufferStatus, ContentView, Heuristic, Key, Lifecycle};

/// Evicts the key with the fewest insertions since it entered the buffer.
pub struct Lfu<K: Key> {
    count: Ranked<K, u64>,
}

impl<K: Key> Lfu<K> {
    pub const NAME: &'static str = "lfu";

    pub fn new(capacity: Option<usize>) -> Self {
        Self {
            count: Ranked::new("count", capacity),
        }
    }
}

impl<K: Key> Heuristic<K> for Lfu<K> {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn select(&mut self, _content: &dyn ContentView<K>, _position: u64) -> K {
        self.count.least()
    }

    fn on_insert(&mut self, key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {
        let count = self.count.get(key).unwrap_or(0);
        self.count.set(key.clone(), count + 1);
    }

    fn on_evict(&mut self, key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {
        self.count.remove(key);
    }

    fn private_buffers(&self) -> Vec<BufferStatus> {
        vec![self.count.status()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::{Buffer, Clock};

    #[test]
    fn evicts_the_least_frequently_inserted_key() {
        let clock = Clock::new();
        let mut b = Buffer::new("b", Some(2), Box::new(Lfu::new(Some(2))), clock, None);
        b.ins("x", ());
        b.ins("x", ());
        b.ins("y", ());
        assert_eq!(b.ins("z", ()), Some(("y", ())));
        // z now has one insertion, x two.
        assert_eq!(b.ins("w", ()), Some(("z", ())));
    }
}
