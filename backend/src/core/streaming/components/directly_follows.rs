//! Activity, directly-follows, start and end counters per object type, fed by [`ObjectFact`]s.
//!
//! - `act`: `(ot, a) → count` of occurrences of `a` at objects of type `ot`;
//! - `arc`: `(a', a, ot) → count` of directly-follows steps;
//! - `start`: `(ot, a) → count` of objects first seen with `a`;
//! - `end`: `(ot, a) → number of objects whose last activity is a`. A count that would drop to 0
//!   is deleted, so `dom(end)` holds exactly the current end activities.
//!
//! Since `end` is updated with every step, evicting an object needs no handling: its count stays
//! at its last activity, which is its end activity as far as the buffers know.
//!
//! The model is the OC-DFG of `models::dfg`: one DFG per object type, like the offline OC-DFG
//! obtained by flattening the log on each object type.

use std::borrow::Cow;

use super::counter::{dec, inc};
use super::object_state::ObjectFact;
use crate::core::streaming::framework::{
    Buffer, BufferSpec, BufferStatus, BuildContext, ConfigError,
};
use crate::core::streaming::symbols::{Act, ObjType, Symbols};
use crate::models::dfg::{DirectlyFollowsGraph, OCDirectlyFollowsGraph};

pub struct DirectlyFollowsCounts {
    activities: Buffer<(ObjType, Act), u64>,
    arcs: Buffer<(Act, Act, ObjType), u64>,
    starts: Buffer<(ObjType, Act), u64>,
    ends: Buffer<(ObjType, Act), u64>,
}

impl DirectlyFollowsCounts {
    pub const ACT: BufferSpec =
        BufferSpec::new("act", "The frequency of each activity per object type.")
            .entries("(object type, activity)", "count")
            .capacity(200)
            .holds_model();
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
            activities: ctx.buffer(Self::ACT)?,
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
                    inc(&mut self.activities, (object_type, activity));
                    inc(&mut self.arcs, (previous, activity, object_type));
                    dec(&mut self.ends, (object_type, previous));
                    inc(&mut self.ends, (object_type, activity));
                }
                ObjectFact::FirstSeen {
                    object_type,
                    activity,
                    ..
                } => {
                    inc(&mut self.activities, (object_type, activity));
                    inc(&mut self.starts, (object_type, activity));
                    inc(&mut self.ends, (object_type, activity));
                }
                ObjectFact::Evicted { .. } => {}
            }
        }
    }

    /// The OC-DFG of `dom(act)`, `dom(arc)`, `dom(start)` and `dom(end)`.
    pub fn model(&self, symbols: &Symbols) -> OCDirectlyFollowsGraph<'static> {
        oc_dfg(
            symbols,
            self.activities.iter().map(|(&(ot, a), &n)| (ot, a, n)),
            self.arcs.iter().map(|(&(a, b, ot), &n)| (a, b, ot, n)),
            self.starts.keys().copied(),
            self.ends.keys().copied(),
        )
    }

    pub fn buffers(&self) -> Vec<BufferStatus> {
        vec![
            self.activities.status(),
            self.arcs.status(),
            self.starts.status(),
            self.ends.status(),
        ]
    }
}

/// Builds the OC-DFG of `models::dfg` from interned counts: `(ot, a, count)` activities,
/// `(a', a, ot, count)` arcs and `(ot, a)` start and end activities.
pub fn oc_dfg(
    symbols: &Symbols,
    activities: impl IntoIterator<Item = (ObjType, Act, u64)>,
    arcs: impl IntoIterator<Item = (Act, Act, ObjType, u64)>,
    starts: impl IntoIterator<Item = (ObjType, Act)>,
    ends: impl IntoIterator<Item = (ObjType, Act)>,
) -> OCDirectlyFollowsGraph<'static> {
    let mut model = OCDirectlyFollowsGraph::new();
    let name = |a: Act| symbols.activity(a).to_string();
    let count = |n: u64| u32::try_from(n).unwrap_or(u32::MAX);
    let ot_name = |ot: ObjType| symbols.object_type(ot).to_string();
    for (ot, a, n) in activities {
        dfg_of(&mut model, ot_name(ot)).add_activity(name(a), count(n));
    }
    for (a, b, ot, n) in arcs {
        dfg_of(&mut model, ot_name(ot)).add_df_relation(
            Cow::Owned(name(a)),
            Cow::Owned(name(b)),
            count(n),
        );
    }
    for (ot, a) in starts {
        dfg_of(&mut model, ot_name(ot)).add_start_activity(name(a));
    }
    for (ot, a) in ends {
        dfg_of(&mut model, ot_name(ot)).add_end_activity(name(a));
    }
    model
}

/// The DFG of an object type in an OC-DFG, created empty if missing.
pub fn dfg_of<'m>(
    model: &'m mut OCDirectlyFollowsGraph<'static>,
    object_type: String,
) -> &'m mut DirectlyFollowsGraph<'static> {
    model
        .object_type_to_dfg
        .entry(object_type)
        .or_insert_with(DirectlyFollowsGraph::new)
}
