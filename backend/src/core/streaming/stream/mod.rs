//! Object-centric event streams.
//!
//! A stream is a sequence of items. Each item is an event or an object-to-object (O2O) update
//! with a timestamp. Timestamps never decrease, and every object always has the same type.

pub mod live;
pub(crate) mod replay;

pub use replay::Stream;

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use super::symbols::{Act, EventId, Obj, ObjType, Qualifier};

/// A qualified event-to-object relation.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Relation {
    pub obj: Obj,
    pub object_type: ObjType,
    pub qualifier: Qualifier,
}

/// An event with its activity and its relations to objects.
///
/// The relations are kept in a fixed order (object, then qualifier) rather than as a set: the
/// order in which an algorithm inserts the objects of an event decides which keys are evicted, so
/// a fixed order keeps runs deterministic.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Event {
    pub id: EventId,
    pub activity: Act,
    pub relations: Vec<Relation>,
}

/// An object with its type.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TypedObject {
    pub obj: Obj,
    pub object_type: ObjType,
}

impl Event {
    /// The related objects without duplicates, in relation order.
    pub fn typed_objects(&self) -> Vec<TypedObject> {
        let mut objects: Vec<TypedObject> = Vec::with_capacity(self.relations.len());
        for relation in &self.relations {
            let typed = TypedObject {
                obj: relation.obj,
                object_type: relation.object_type,
            };
            if !objects.contains(&typed) {
                objects.push(typed);
            }
        }
        objects
    }
}

/// An object-to-object relation that becomes known at the item's timestamp.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct O2OUpdate {
    pub source: TypedObject,
    pub qualifier: Qualifier,
    pub target: TypedObject,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Content {
    Event(Event),
    O2O(O2OUpdate),
}

/// A stream item: an event or an O2O update with its timestamp.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StreamItem {
    pub time: DateTime<FixedOffset>,
    pub content: Content,
}

impl StreamItem {
    pub fn event(&self) -> Option<&Event> {
        match &self.content {
            Content::Event(event) => Some(event),
            Content::O2O(_) => None,
        }
    }
}

/// Which kinds of items a replay includes.
///
/// Leaving out kinds an algorithm ignores does not change its buffers, but it changes the
/// positions of the remaining items, and positions are what heuristics measure time in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StreamOptions {
    pub events: bool,
    pub o2o_updates: bool,
}

impl StreamOptions {
    pub const EVENTS: Self = Self {
        events: true,
        o2o_updates: false,
    };
}

impl Default for StreamOptions {
    fn default() -> Self {
        Self::EVENTS
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use chrono::TimeZone;

    use super::*;
    use crate::core::streaming::symbols::Symbols;

    /// An event item with unqualified relations to `(object, type)` pairs, in the given order.
    pub(crate) fn event(
        symbols: &mut Symbols,
        activity: &str,
        objects: &[(&str, &str)],
    ) -> StreamItem {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let qualifier = symbols.intern_qualifier("");
        let relations = objects
            .iter()
            .map(|(obj, object_type)| Relation {
                obj: symbols.intern_object(obj),
                object_type: symbols.intern_object_type(object_type),
                qualifier,
            })
            .collect();
        StreamItem {
            time: FixedOffset::east_opt(0)
                .unwrap()
                .timestamp_opt(0, 0)
                .unwrap(),
            content: Content::Event(Event {
                id: symbols.intern_event(&format!("e{id}")),
                activity: symbols.intern_activity(activity),
                relations,
            }),
        }
    }
}
