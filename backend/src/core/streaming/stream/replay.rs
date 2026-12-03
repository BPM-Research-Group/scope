//! Replay of an OCEL as a stream.
//!
//! Order: items are ordered by timestamp; items with equal timestamps by kind (events before O2O
//! updates) and then by id, so every replay of a log yields the same stream. The relations of an
//! event are ordered by object id and qualifier.
//!
//! Conventions for information an OCEL does not provide:
//! - O2O relations carry no timestamp. Each is placed at the first event of its source object;
//!   relations whose source has no event are skipped.
//! - Relations to objects that are not in the objects table are skipped (their type is unknown),
//!   and so are events without any remaining relation.
//!
//! The result is well-formed: timestamps never decrease, and every object has the single type the
//! objects table gives it.

use chrono::{DateTime, FixedOffset};
use rustc_hash::FxHashMap;

use super::{Content, Event, O2OUpdate, Relation, StreamItem, StreamOptions, TypedObject};
use crate::core::streaming::symbols::{Obj, Symbols};
use crate::models::ocel::OCEL;

/// A finite stream replayed from an OCEL, with the names behind its ids.
#[derive(Debug, Clone)]
pub struct Stream {
    pub items: Vec<StreamItem>,
    pub symbols: Symbols,
}

impl Stream {
    pub fn from_ocel(ocel: &OCEL, options: StreamOptions) -> Self {
        let mut symbols = Symbols::default();
        let mut object_types: FxHashMap<Obj, TypedObject> = FxHashMap::default();
        for object in &ocel.objects {
            let obj = symbols.intern_object(&object.id);
            let object_type = symbols.intern_object_type(&object.object_type);
            object_types.insert(obj, TypedObject { obj, object_type });
        }

        let mut events: Vec<(DateTime<FixedOffset>, &str, Event)> = Vec::new();
        let mut first_seen: FxHashMap<Obj, (DateTime<FixedOffset>, usize)> = FxHashMap::default();
        for event in &ocel.events {
            let mut relations: Vec<(&str, &str, Relation)> = Vec::new();
            for rel in &event.relationships {
                let Some(typed) = symbols
                    .find_object(&rel.object_id)
                    .and_then(|o| object_types.get(&o).copied())
                else {
                    continue;
                };
                let relation = Relation {
                    obj: typed.obj,
                    object_type: typed.object_type,
                    qualifier: symbols.intern_qualifier(&rel.qualifier),
                };
                relations.push((rel.object_id.as_str(), rel.qualifier.as_str(), relation));
            }
            if relations.is_empty() {
                continue;
            }
            relations.sort_by(|x, y| (x.0, x.1).cmp(&(y.0, y.1)));
            let item = Event {
                id: symbols.intern_event(&event.id),
                activity: symbols.intern_activity(&event.event_type),
                relations: relations.into_iter().map(|(_, _, r)| r).collect(),
            };
            events.push((event.time, event.id.as_str(), item));
        }
        events.sort_by(|x, y| (x.0, x.1).cmp(&(y.0, y.1)));
        for (index, (time, _, event)) in events.iter().enumerate() {
            for relation in &event.relations {
                first_seen.entry(relation.obj).or_insert((*time, index));
            }
        }

        // (time, kind, rank within kind) -> item
        let mut keyed: Vec<((DateTime<FixedOffset>, u8, usize), StreamItem)> = Vec::new();
        if options.o2o_updates {
            let mut o2o: Vec<((DateTime<FixedOffset>, usize, &str, &str, &str), O2OUpdate)> =
                Vec::new();
            for object in &ocel.objects {
                let Some(source) = symbols
                    .find_object(&object.id)
                    .and_then(|o| object_types.get(&o).copied())
                else {
                    continue;
                };
                let Some(&(time, index)) = first_seen.get(&source.obj) else {
                    continue;
                };
                for rel in &object.relationships {
                    let Some(target) = symbols
                        .find_object(&rel.object_id)
                        .and_then(|o| object_types.get(&o).copied())
                    else {
                        continue;
                    };
                    let update = O2OUpdate {
                        source,
                        qualifier: symbols.intern_qualifier(&rel.qualifier),
                        target,
                    };
                    let order = (
                        time,
                        index,
                        object.id.as_str(),
                        rel.object_id.as_str(),
                        rel.qualifier.as_str(),
                    );
                    o2o.push((order, update));
                }
            }
            o2o.sort_by(|x, y| x.0.cmp(&y.0));
            for (rank, ((time, ..), update)) in o2o.into_iter().enumerate() {
                let item = StreamItem {
                    time,
                    content: Content::O2O(update),
                };
                keyed.push(((time, 1, rank), item));
            }
        }
        if options.events {
            for (rank, (time, _, event)) in events.into_iter().enumerate() {
                let item = StreamItem {
                    time,
                    content: Content::Event(event),
                };
                keyed.push(((time, 0, rank), item));
            }
        }
        keyed.sort_by(|x, y| x.0.cmp(&y.0));

        Self {
            items: keyed.into_iter().map(|(_, item)| item).collect(),
            symbols,
        }
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::models::ocel::{OCELEvent, OCELObject, OCELRelationship, OCELType};
    use chrono::TimeZone;

    fn time(minute: u32) -> DateTime<FixedOffset> {
        FixedOffset::east_opt(0)
            .unwrap()
            .with_ymd_and_hms(2026, 1, 1, 0, minute, 0)
            .unwrap()
    }

    /// Builds an OCEL from (event id, activity, minute, objects) and (object, type) rows.
    pub(crate) fn ocel(
        events: &[(&str, &str, u32, &[&str])],
        objects: &[(&str, &str)],
        o2o: &[(&str, &str)],
    ) -> OCEL {
        let mut event_types: Vec<String> = events.iter().map(|e| e.1.to_string()).collect();
        event_types.sort();
        event_types.dedup();
        let mut object_types: Vec<String> = objects.iter().map(|o| o.1.to_string()).collect();
        object_types.sort();
        object_types.dedup();
        let named = |name: String| OCELType {
            name,
            attributes: vec![],
        };
        OCEL {
            event_types: event_types.into_iter().map(named).collect(),
            object_types: object_types.into_iter().map(named).collect(),
            events: events
                .iter()
                .map(|(id, activity, minute, objs)| OCELEvent {
                    id: id.to_string(),
                    event_type: activity.to_string(),
                    time: time(*minute),
                    attributes: vec![],
                    relationships: objs.iter().map(|o| OCELRelationship::new(o, "")).collect(),
                })
                .collect(),
            objects: objects
                .iter()
                .map(|(id, object_type)| OCELObject {
                    id: id.to_string(),
                    object_type: object_type.to_string(),
                    attributes: vec![],
                    relationships: o2o
                        .iter()
                        .filter(|(source, _)| source == id)
                        .map(|(_, target)| OCELRelationship::new(target, "contains"))
                        .collect(),
                })
                .collect(),
        }
    }

    fn activities(stream: &Stream) -> Vec<String> {
        stream
            .items
            .iter()
            .map(|item| match &item.content {
                Content::Event(e) => stream.symbols.activity(e.activity).to_string(),
                Content::O2O(u) => format!(
                    "o2o {}->{}",
                    stream.symbols.object(u.source.obj),
                    stream.symbols.object(u.target.obj)
                ),
            })
            .collect()
    }

    #[test]
    fn events_are_ordered_by_time_then_id() {
        let log = ocel(
            &[
                ("e3", "ship", 2, &["o1"]),
                ("e2", "pay", 1, &["o1"]),
                ("e1", "place", 1, &["o1", "i1"]),
            ],
            &[("o1", "order"), ("i1", "item")],
            &[],
        );
        let stream = Stream::from_ocel(&log, StreamOptions::EVENTS);
        assert_eq!(activities(&stream), ["place", "pay", "ship"]);
    }

    #[test]
    fn relations_are_sorted_and_unknown_objects_dropped() {
        let log = ocel(
            &[
                ("e1", "place", 0, &["o1", "i2", "x9", "i1"]),
                ("e2", "noise", 1, &["x9"]),
            ],
            &[("o1", "order"), ("i1", "item"), ("i2", "item")],
            &[],
        );
        let stream = Stream::from_ocel(&log, StreamOptions::EVENTS);
        assert_eq!(stream.len(), 1);
        let event = stream.items[0].event().unwrap();
        let names: Vec<&str> = event
            .relations
            .iter()
            .map(|r| stream.symbols.object(r.obj))
            .collect();
        assert_eq!(names, ["i1", "i2", "o1"]);
    }

    #[test]
    fn o2o_updates_follow_the_first_event_of_their_source() {
        let log = ocel(
            &[("e1", "place", 0, &["o1"]), ("e2", "pick", 0, &["i1"])],
            &[("o1", "order"), ("i1", "item"), ("i2", "item")],
            &[("o1", "i1"), ("i2", "o1")],
        );
        let stream = Stream::from_ocel(
            &log,
            StreamOptions {
                events: true,
                o2o_updates: true,
            },
        );
        // i2 has no event, so its relation is skipped; o1 -> i1 follows all events at time 0.
        assert_eq!(activities(&stream), ["place", "pick", "o2o o1->i1"]);
    }
}
