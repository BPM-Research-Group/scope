//! Interned identifiers.
//!
//! A replay interns every activity, object type, object, qualifier and event id once, so stream
//! items and buffer keys are small `Copy` values. The table belongs to the stream, not to an
//! algorithm: algorithms only see the ids and never read the table, so it does not count towards
//! their memory. Models use the ids as well; [`Symbols`] turns them back into names for output.

use rustc_hash::FxHashMap;
use serde::Serialize;

macro_rules! symbol {
    ($(#[$doc:meta])* $name:ident) => {
        $(#[$doc])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
        pub struct $name(pub u32);
    };
}

symbol!(
    /// An activity (event type).
    Act
);
symbol!(
    /// An object type.
    ObjType
);
symbol!(
    /// An object.
    Obj
);
symbol!(
    /// A qualifier of an event-to-object or object-to-object relation.
    Qualifier
);
symbol!(
    /// An event of the replayed log.
    EventId
);

/// The names behind the interned ids of one stream.
#[derive(Debug, Default, Clone)]
pub struct Symbols {
    activities: Interner,
    object_types: Interner,
    objects: Interner,
    qualifiers: Interner,
    events: Interner,
}

impl Symbols {
    pub fn activity(&self, act: Act) -> &str {
        self.activities.name(act.0)
    }

    pub fn object_type(&self, ot: ObjType) -> &str {
        self.object_types.name(ot.0)
    }

    pub fn object(&self, o: Obj) -> &str {
        self.objects.name(o.0)
    }

    pub fn qualifier(&self, q: Qualifier) -> &str {
        self.qualifiers.name(q.0)
    }

    pub fn event(&self, e: EventId) -> &str {
        self.events.name(e.0)
    }

    pub fn intern_activity(&mut self, name: &str) -> Act {
        Act(self.activities.intern(name))
    }

    pub fn intern_object_type(&mut self, name: &str) -> ObjType {
        ObjType(self.object_types.intern(name))
    }

    pub fn intern_object(&mut self, name: &str) -> Obj {
        Obj(self.objects.intern(name))
    }

    pub fn intern_qualifier(&mut self, name: &str) -> Qualifier {
        Qualifier(self.qualifiers.intern(name))
    }

    pub fn intern_event(&mut self, name: &str) -> EventId {
        EventId(self.events.intern(name))
    }

    /// The id of an already interned object, if any.
    pub fn find_object(&self, name: &str) -> Option<Obj> {
        self.objects.find(name).map(Obj)
    }

    /// The id of an already interned activity, if any.
    pub fn find_activity(&self, name: &str) -> Option<Act> {
        self.activities.find(name).map(Act)
    }

    /// The id of an already interned object type, if any.
    pub fn find_object_type(&self, name: &str) -> Option<ObjType> {
        self.object_types.find(name).map(ObjType)
    }
}

#[derive(Debug, Default, Clone)]
struct Interner {
    ids: FxHashMap<String, u32>,
    names: Vec<String>,
}

impl Interner {
    fn intern(&mut self, name: &str) -> u32 {
        if let Some(&id) = self.ids.get(name) {
            return id;
        }
        let id = u32::try_from(self.names.len()).expect("more than u32::MAX symbols");
        self.ids.insert(name.to_string(), id);
        self.names.push(name.to_string());
        id
    }

    fn find(&self, name: &str) -> Option<u32> {
        self.ids.get(name).copied()
    }

    fn name(&self, id: u32) -> &str {
        &self.names[id as usize]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interning_is_stable() {
        let mut symbols = Symbols::default();
        let a = symbols.intern_activity("place");
        let b = symbols.intern_activity("pay");
        assert_ne!(a, b);
        assert_eq!(symbols.intern_activity("place"), a);
        assert_eq!(symbols.activity(b), "pay");
        assert_eq!(symbols.find_activity("pay"), Some(b));
        assert_eq!(symbols.find_activity("ship"), None);
    }
}
