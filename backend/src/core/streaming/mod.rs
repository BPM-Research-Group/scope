//! Buffer-based online algorithms on object-centric event streams.
//!
//! Everything an online algorithm remembers is stored in buffers with a finite capacity. When a key
//! is inserted into a full buffer, the buffer's heuristic selects a key to evict, and the evicted
//! entry is handed back to the algorithm. The memory of an algorithm is therefore the sum of the
//! capacities of its buffers and of the private buffers of their heuristics, known before the run.
//!
//! - [`symbols`]: interned activities, object types, objects and qualifiers.
//! - [`stream`]: stream items and the replay of an OCEL as a stream.
//! - [`framework`]: buffers, heuristics and the clock of a run.
//! - [`heuristics`]: FIFO, LRU, LFU, LFU-DA, random replacement and the lifecycle heuristic.
//! - [`components`]: reusable parts of algorithms, e.g. the object buffer.
//! - [`algorithms`]: online buffer algorithms, e.g. directly-follows (`A_df`).
//! - [`engine`]: the paced replay of an OCEL through several runs, for the live API.
//! - [`eval`]: evaluation and debugging runs on replayed OCELs.
//! - [`cli`]: `backend stream …` for evaluation scripts.
//!
//! The design follows the framework of `sebmne/ocelescope-module-streaming` (strictly bounded
//! buffers, eviction on insertion, heuristics with private buffers), reimplemented for SCOPE.

// The framework is built up before it is wired into the API.
#![allow(dead_code, unused_imports)]

pub mod algorithms;
pub mod cli;
pub mod components;
pub mod engine;
pub mod eval;
pub mod framework;
pub mod heuristics;
pub mod stream;
pub mod symbols;
