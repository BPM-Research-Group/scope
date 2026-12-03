//! Directly-follows, start and end counters per object type, fed by [`ObjectFact`]s.
//!
//! - `arc`: `(a', a, ot) → count` of directly-follows steps;
//! - `start`: `(ot, a) → count` of objects first seen with `a`;
//! - `end`: `(ot, a) → number of objects whose last activity is a`. A count that would drop to 0
//!   is deleted, so `dom(end)` holds exactly the current end activities.
//!
//! Since `end` is updated with every step, evicting an object needs no handling: its count stays
//! at its last activity, which is its end activity as far as the buffers know.

use super::counter::{dec, inc};
use super::object_state::ObjectFact;
use crate::core::streaming::framework::{
    Buffer, BufferSpec, BufferStatus, BuildContext, ConfigError,
};
use crate::core::streaming::models::OcDfg;
use crate::core::streaming::symbols::{Act, ObjType};

pub struct DirectlyFollowsCounts {
    arcs: Buffer<(Act, Act, ObjType), u64>,
    starts: Buffer<(ObjType, Act), u64>,
    ends: Buffer<(ObjType, Act), u64>,
}

impl DirectlyFollowsCounts {
    pub const ARC: BufferSpec =
        BufferSpec::new("arc", "The frequency of each directly-follows arc.")
            .entries("(a', a, object type)", "count")
            .capacity(1000)
            .holds_model();
    pub const START: BufferSpec = BufferSpec::new("start", "The frequency of each start activity.")
        .entries("(object type, activity)", "count")
        .capacity(200)
        .holds_model();
    pub const END: BufferSpec = BufferSpec::new(
        "end",
        "The number of objects that currently end with each activity.",
    )
    .entries("(object type, activity)", "count")
    .capacity(200)
    .holds_model();

    pub fn build(ctx: &mut BuildContext<'_>) -> Result<Self, ConfigError> {
        Ok(Self {
            arcs: ctx.buffer(Self::ARC)?,
            starts: ctx.buffer(Self::START)?,
            ends: ctx.buffer(Self::END)?,
        })
    }

    pub fn update(&mut self, facts: &[ObjectFact]) {
        for fact in facts {
            match *fact {
                ObjectFact::Step {
                    object_type,
                    previous,
                    activity,
                    ..
                } => {
                    inc(&mut self.arcs, (previous, activity, object_type));
                    dec(&mut self.ends, (object_type, previous));
                    inc(&mut self.ends, (object_type, activity));
                }
                ObjectFact::FirstSeen {
                    object_type,
                    activity,
                    ..
                } => {
                    inc(&mut self.starts, (object_type, activity));
                    inc(&mut self.ends, (object_type, activity));
                }
                ObjectFact::Evicted { .. } => {}
            }
        }
    }

    /// The OC-DFG `(dom(arc), dom(start), dom(end))` with counts.
    pub fn model(&self) -> OcDfg {
        OcDfg::new(
            self.arcs.iter().map(|(&(a, b, ot), &n)| (a, b, ot, n)),
            self.starts.iter().map(|(&(ot, a), &n)| (ot, a, n)),
            self.ends.iter().map(|(&(ot, a), &n)| (ot, a, n)),
        )
    }

    pub fn buffers(&self) -> Vec<BufferStatus> {
        vec![self.arcs.status(), self.starts.status(), self.ends.status()]
    }
}
