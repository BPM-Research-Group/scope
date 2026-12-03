//! Evaluation and debugging of online algorithms on replayed OCELs (backend only).
//!
//! - [`offline`]: compare a buffer algorithm with an offline computation on every prefix, to debug
//!   an algorithm, not to evaluate it.

pub mod offline;

pub use offline::{Divergence, OfflineReference, first_divergence};
