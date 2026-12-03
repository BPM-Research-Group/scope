//! Eviction heuristics.
//!
//! The cache replacement strategies of Liss et al. (positions replace timestamps; ties go to the
//! least key):
//!
//! | Heuristic | private statistic p(k)               | h(b, p, i)                     |
//! |-----------|--------------------------------------|--------------------------------|
//! | FIFO      | position of the first insertion      | argmin p(k), O(log c)          |
//! | LRU       | position of the last insertion       | argmin p(k), O(log c)          |

mod fifo;
mod lru;
mod ranked;

pub use fifo::Fifo;
pub use lru::Lru;
