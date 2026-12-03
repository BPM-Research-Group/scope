//! Eviction heuristics.
//!
//! The cache replacement strategies of Liss et al. (positions replace timestamps; ties go to the
//! least key):
//!
//! | Heuristic | private statistic p(k)               | h(b, p, i)                     |
//! |-----------|--------------------------------------|--------------------------------|
//! | FIFO      | position of the first insertion      | argmin p(k), O(log c)          |
//! | LRU       | position of the last insertion       | argmin p(k), O(log c)          |
//! | LFU       | number of insertions                 | argmin p(k), O(log c)          |
//! | LFU-DA    | (first position f_k, count n_k)      | argmin norm(f_k)+norm(n_k), O(c) |
//! | Random    | none                                 | seeded uniform choice, O(1)    |
//!
//! The lifecycle heuristic ([`LifecycleHeuristic`]) evicts the object that exceeds its expected
//! lifetime the most, learnt from a bounded histogram of the lifecycles of evicted objects.

mod fifo;
mod lfu;
mod lfu_da;
mod lifecycle;
mod lru;
mod random;
mod ranked;

pub use fifo::Fifo;
pub use lfu::Lfu;
pub use lfu_da::LfuDa;
pub use lifecycle::{LifecycleHeuristic, LifecycleParams, expected_lifetime};
pub use lru::Lru;
pub use random::{RandomParams, RandomReplacement};
