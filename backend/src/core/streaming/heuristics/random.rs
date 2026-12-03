use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde::{Deserialize, Serialize};

use crate::core::streaming::framework::{ContentView, Heuristic, Key};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct RandomParams {
    /// Seed of the random choices.
    pub seed: u64,
}

/// Evicts a buffered key chosen uniformly at random (seeded). No private buffers.
pub struct RandomReplacement {
    rng: StdRng,
}

impl RandomReplacement {
    pub const NAME: &'static str = "random";

    pub fn new(params: &RandomParams) -> Self {
        Self {
            rng: StdRng::seed_from_u64(params.seed),
        }
    }
}

impl<K: Key> Heuristic<K> for RandomReplacement {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn select(&mut self, content: &dyn ContentView<K>, _position: u64) -> K {
        content.key_at(self.rng.gen_range(0..content.len())).clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::{Buffer, Clock, Memory};

    fn evictions(seed: u64) -> Vec<u32> {
        let params = RandomParams { seed };
        let mut b = Buffer::new(
            "b",
            Some(3),
            Box::new(RandomReplacement::new(&params)),
            Clock::new(),
            None,
        );
        (0..50u32)
            .filter_map(|k| b.ins(k, ()).map(|(victim, _)| victim))
            .collect()
    }

    #[test]
    fn is_deterministic_per_seed() {
        assert_eq!(evictions(7), evictions(7));
        assert_ne!(evictions(7), evictions(8));
    }

    #[test]
    fn has_no_private_memory() {
        let b: Buffer<u32, ()> = Buffer::new(
            "b",
            Some(3),
            Box::new(RandomReplacement::new(&RandomParams::default())),
            Clock::new(),
            None,
        );
        assert_eq!(b.memory(), Memory::Bounded(3));
    }
}
