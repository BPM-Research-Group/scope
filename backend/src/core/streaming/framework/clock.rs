use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

/// The position of the current stream item, shared by all buffers and heuristics of a run.
///
/// The run advances the clock to `i` before it processes item `s_i`, so positions start at 1.
/// Heuristics measure time in positions, not in timestamps.
#[derive(Clone, Debug, Default)]
pub struct Clock(Arc<AtomicU64>);

impl Clock {
    pub fn new() -> Self {
        Self::default()
    }

    /// The position of the item being processed (0 before the first item).
    pub fn position(&self) -> u64 {
        self.0.load(Ordering::Relaxed)
    }

    /// Moves to the next item and returns its position.
    pub fn advance(&self) -> u64 {
        self.0.fetch_add(1, Ordering::Relaxed) + 1
    }
}
