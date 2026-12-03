//! Reusable parts of online buffer algorithms.
//!
//! A component owns buffers, creates them from the [`BuildContext`](super::framework::BuildContext)
//! and offers `update` methods. Components pass per-item **facts** downstream (e.g.
//! [`ObjectFact::Step`]) instead of reading each other's buffers mid-update, so an algorithm is
//! mostly the wiring of components plus `emit`. Facts are an implementation pattern, not part of
//! the formal framework.

mod counter;
mod directly_follows;
mod object_state;

pub use counter::{dec, inc};
pub use directly_follows::{DirectlyFollowsCounts, dfg_of, oc_dfg};
pub use object_state::{ObjectEntry, ObjectFact, ObjectState};
