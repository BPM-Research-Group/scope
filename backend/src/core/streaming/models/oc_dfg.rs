use serde_json::json;

use crate::core::streaming::framework::StreamModel;
use crate::core::streaming::symbols::{Act, ObjType, Symbols};

/// An object-centric directly-follows graph with counts, sorted for comparison.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct OcDfg {
    /// `(source, target, object type, count)`
    pub arcs: Vec<(Act, Act, ObjType, u64)>,
    /// `(object type, activity, count)`
    pub starts: Vec<(ObjType, Act, u64)>,
    /// `(object type, activity, count)`
    pub ends: Vec<(ObjType, Act, u64)>,
}

impl OcDfg {
    pub fn new(
        arcs: impl IntoIterator<Item = (Act, Act, ObjType, u64)>,
        starts: impl IntoIterator<Item = (ObjType, Act, u64)>,
        ends: impl IntoIterator<Item = (ObjType, Act, u64)>,
    ) -> Self {
        let mut model = Self {
            arcs: arcs.into_iter().collect(),
            starts: starts.into_iter().collect(),
            ends: ends.into_iter().collect(),
        };
        model.arcs.sort();
        model.starts.sort();
        model.ends.sort();
        model
    }
}

impl StreamModel for OcDfg {
    fn to_json(&self, symbols: &Symbols) -> serde_json::Value {
        let endpoints = |rows: &[(ObjType, Act, u64)]| {
            rows.iter()
                .map(|&(ot, a, n)| {
                    json!({
                        "object_type": symbols.object_type(ot),
                        "activity": symbols.activity(a),
                        "count": n,
                    })
                })
                .collect::<Vec<_>>()
        };
        json!({
            "arcs": self.arcs.iter().map(|&(a, b, ot, n)| json!({
                "source": symbols.activity(a),
                "target": symbols.activity(b),
                "object_type": symbols.object_type(ot),
                "count": n,
            })).collect::<Vec<_>>(),
            "start": endpoints(&self.starts),
            "end": endpoints(&self.ends),
        })
    }
}
