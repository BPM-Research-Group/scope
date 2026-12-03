use crate::core::streaming::framework::{
    BufferStatus, ContentView, Heuristic, Key, Lifecycle, PrivateMap,
};

/// LFU with dynamic aging: evicts the key that is used least and resided longest,
/// `argmin norm(f_k) + norm(n_k)` for the position `f_k` of its first insertion and its number
/// `n_k` of insertions, with min-max normalisation over the buffered keys. O(c) per selection.
pub struct LfuDa<K: Key> {
    stats: PrivateMap<K, (u64, u64)>,
}

impl<K: Key> LfuDa<K> {
    pub const NAME: &'static str = "lfu_da";

    pub fn new(capacity: Option<usize>) -> Self {
        Self {
            stats: PrivateMap::new("first, count", capacity),
        }
    }
}

fn norm(value: u64, low: u64, high: u64) -> f64 {
    if high == low {
        0.0
    } else {
        (value - low) as f64 / (high - low) as f64
    }
}

impl<K: Key> Heuristic<K> for LfuDa<K> {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn select(&mut self, _content: &dyn ContentView<K>, _position: u64) -> K {
        let (mut first_low, mut first_high) = (u64::MAX, 0);
        let (mut count_low, mut count_high) = (u64::MAX, 0);
        for (_, &(first, count)) in self.stats.iter() {
            first_low = first_low.min(first);
            first_high = first_high.max(first);
            count_low = count_low.min(count);
            count_high = count_high.max(count);
        }
        let mut best: Option<(f64, &K)> = None;
        for (key, &(first, count)) in self.stats.iter() {
            let score = norm(first, first_low, first_high) + norm(count, count_low, count_high);
            let better = match best {
                None => true,
                Some((s, k)) => score < s || (score == s && key < k),
            };
            if better {
                best = Some((score, key));
            }
        }
        best.expect("select on an empty buffer").1.clone()
    }

    fn on_insert(&mut self, key: &K, _lifecycle: Option<Lifecycle>, position: u64) {
        let (first, count) = self.stats.get(key).copied().unwrap_or((position, 0));
        self.stats.set(key.clone(), (first, count + 1));
    }

    fn on_evict(&mut self, key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {
        self.stats.remove(key);
    }

    fn private_buffers(&self) -> Vec<BufferStatus> {
        vec![self.stats.status()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::{Buffer, Clock};

    #[test]
    fn combines_age_and_frequency() {
        let clock = Clock::new();
        let mut b = Buffer::new(
            "b",
            Some(3),
            Box::new(LfuDa::new(Some(3))),
            clock.clone(),
            None,
        );
        clock.advance();
        b.ins("old_frequent", ());
        b.ins("old_frequent", ());
        b.ins("old_frequent", ());
        clock.advance();
        b.ins("old_rare", ());
        clock.advance();
        b.ins("new_rare", ());
        clock.advance();
        // old_frequent: 0 + 1, old_rare: 0.5 + 0, new_rare: 1 + 0
        assert_eq!(b.ins("next", ()), Some(("old_rare", ())));
    }
}
