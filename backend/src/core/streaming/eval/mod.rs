//! Evaluation and debugging of online algorithms on replayed OCELs (backend only).
//!
//! - [`lockstep`]: run a configuration, optionally next to its unbounded reference run, and record
//!   memory, buffer statistics (incl. premature evictions), timings and models at checkpoints.
//! - [`offline`]: compare a buffer algorithm with an offline computation on every prefix, to debug
//!   an algorithm, not to evaluate it.

pub mod lockstep;
pub mod offline;

pub use lockstep::{Checkpoint, EvalOptions, Report, evaluate};
pub use offline::{Divergence, OfflineReference, first_divergence};
