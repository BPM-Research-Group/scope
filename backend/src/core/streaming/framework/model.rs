//! What online algorithms emit.
//!
//! Emitted models are the model types of `crate::models` (e.g. the OC-DFG of `models::dfg`, the
//! OCPT of `models::ocpt`), serialized to JSON and tagged with their [`ModelKind`], so that the
//! frontend can pick a view per kind and evaluations can compare models of the same kind.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The kind of an emitted model. Add a kind for every new model type an algorithm emits.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelKind {
    /// `models::dfg::OCDirectlyFollowsGraph`.
    Ocdfg,
    /// `models::ocpt::OcptFE`.
    Ocpt,
}

impl ModelKind {
    pub fn label(self) -> &'static str {
        match self {
            ModelKind::Ocdfg => "OC-DFG",
            ModelKind::Ocpt => "OCPT",
        }
    }

    /// A form of a serialized model that is equal for equal models: serializations of hash maps
    /// and sets have no fixed order, so arrays of the OC-DFG are sorted.
    pub fn canonical(self, model: &Value) -> Value {
        match self {
            ModelKind::Ocdfg => sort_arrays(model),
            ModelKind::Ocpt => model.clone(),
        }
    }
}

fn sort_arrays(value: &Value) -> Value {
    match value {
        Value::Array(items) => {
            let mut items: Vec<Value> = items.iter().map(sort_arrays).collect();
            items.sort_by_cached_key(|v| v.to_string());
            Value::Array(items)
        }
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(k, v)| (k.clone(), sort_arrays(v)))
                .collect(),
        ),
        other => other.clone(),
    }
}

/// A model emitted by a run.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct EmittedModel {
    pub kind: ModelKind,
    pub data: Value,
}

impl EmittedModel {
    pub fn new(kind: ModelKind, model: &impl Serialize) -> Self {
        Self {
            kind,
            data: serde_json::to_value(model).expect("models serialize"),
        }
    }

    /// Whether both are the same model (see [`ModelKind::canonical`]).
    pub fn agrees_with(&self, other: &EmittedModel) -> bool {
        self.kind == other.kind
            && self.kind.canonical(&self.data) == other.kind.canonical(&other.data)
    }
}

/// Whether two runs emitted the same models.
pub fn agree(a: &[EmittedModel], b: &[EmittedModel]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| a.agrees_with(b))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ocdfg_arrays_compare_as_multisets() {
        let a = EmittedModel {
            kind: ModelKind::Ocdfg,
            data: json!({"start": ["a", "b"], "arcs": [[["a", "b"], 1], [["b", "a"], 2]]}),
        };
        let b = EmittedModel {
            kind: ModelKind::Ocdfg,
            data: json!({"arcs": [[["b", "a"], 2], [["a", "b"], 1]], "start": ["b", "a"]}),
        };
        assert!(a.agrees_with(&b));
        let ocpt = |data| EmittedModel {
            kind: ModelKind::Ocpt,
            data,
        };
        assert!(!ocpt(json!(["a", "b"])).agrees_with(&ocpt(json!(["b", "a"]))));
    }
}
