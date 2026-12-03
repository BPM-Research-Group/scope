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

mod fifo;
mod lfu;
mod lfu_da;
mod lru;
mod random;
mod ranked;

pub use fifo::Fifo;
pub use lfu::Lfu;
pub use lfu_da::LfuDa;
pub use lru::Lru;
pub use random::{RandomParams, RandomReplacement};
