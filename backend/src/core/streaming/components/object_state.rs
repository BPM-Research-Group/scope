//! The object buffer: the type and last activity of every buffered object.
//!
//! Most object-centric algorithms need to know, for each object of an event, whether it was seen
//! before and with which activity. [`ObjectState`] keeps that in one buffer and reports it as
//! facts. An object that is not buffered (never seen, or evicted) is reported as first seen.

use crate::core::streaming::framework::{
    Buffer, BufferSpec, BufferStatus, BuildContext, ConfigError, HasLifecycle, Lifecycle,
};
use crate::core::streaming::stream::Event;
use crate::core::streaming::symbols::{Act, Obj, ObjType};

/// An entry of the object buffer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ObjectEntry {
    pub object_type: ObjType,
    pub activity: Act,
}

impl HasLifecycle for ObjectEntry {
    fn lifecycle(&self) -> Lifecycle {
        Lifecycle {
            object_type: self.object_type,
            activity: self.activity,
        }
    }
}

/// What happened to an object while an event was processed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ObjectFact {
    /// The object was not buffered: its first occurrence as far as the buffer knows.
    FirstSeen {
        obj: Obj,
        object_type: ObjType,
        activity: Act,
    },
    /// The object was buffered with last activity `previous`.
    Step {
        obj: Obj,
        object_type: ObjType,
        previous: Act,
        activity: Act,
    },
    /// The object was evicted to make room; `entry` is its state at that time.
    Evicted { obj: Obj, entry: ObjectEntry },
}

pub struct ObjectState {
    objects: Buffer<Obj, ObjectEntry>,
}

impl ObjectState {
    pub const SPEC: BufferSpec =
        BufferSpec::new("obj", "The type and last activity of each object.")
            .entries("object", "(object type, last activity)")
            .capacity(500);

    pub fn build(ctx: &mut BuildContext<'_>) -> Result<Self, ConfigError> {
        Ok(Self {
            objects: ctx.lifecycle_buffer(Self::SPEC)?,
        })
    }

    /// Records the event's activity as the last activity of each of its objects and appends the
    /// facts.
    ///
    /// Buffered objects are processed first, so their entries are the most recent ones when new
    /// objects are inserted and may evict.
    pub fn update(&mut self, event: &Event, facts: &mut Vec<ObjectFact>) {
        let activity = event.activity;
        let objects = event.typed_objects();
        let (known, new): (Vec<_>, Vec<_>) = objects
            .into_iter()
            .partition(|o| self.objects.contains_key(&o.obj));
        for o in known {
            let previous = self.objects.get(&o.obj).expect("known object").activity;
            facts.push(ObjectFact::Step {
                obj: o.obj,
                object_type: o.object_type,
                previous,
                activity,
            });
            self.insert(o.obj, o.object_type, activity, facts);
        }
        for o in new {
            facts.push(ObjectFact::FirstSeen {
                obj: o.obj,
                object_type: o.object_type,
                activity,
            });
            self.insert(o.obj, o.object_type, activity, facts);
        }
    }

    fn insert(
        &mut self,
        obj: Obj,
        object_type: ObjType,
        activity: Act,
        facts: &mut Vec<ObjectFact>,
    ) {
        let entry = ObjectEntry {
            object_type,
            activity,
        };
        if let Some((evicted, entry)) = self.objects.ins(obj, entry) {
            facts.push(ObjectFact::Evicted {
                obj: evicted,
                entry,
            });
        }
    }

    pub fn buffer(&self) -> &Buffer<Obj, ObjectEntry> {
        &self.objects
    }

    pub fn buffer_mut(&mut self) -> &mut Buffer<Obj, ObjectEntry> {
        &mut self.objects
    }

    pub fn buffers(&self) -> Vec<BufferStatus> {
        vec![self.objects.status()]
    }
}
