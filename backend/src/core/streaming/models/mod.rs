//! Models emitted by online buffer algorithms. They hold interned ids and resolve them to names in
//! [`StreamModel::to_json`](super::framework::StreamModel::to_json).

mod oc_dfg;

pub use oc_dfg::OcDfg;
