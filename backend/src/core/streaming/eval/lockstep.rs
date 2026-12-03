//! A run and its unbounded reference run, fed the same stream item by item.
//!
//! The reference run has the same algorithm and parameters with every buffer unbounded, so the
//! difference between the two models at a checkpoint is the loss caused by the memory bound.
//! The report holds the models as JSON; measures on them are left to evaluation scripts.

use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::core::streaming::algorithms;
use crate::core::streaming::framework::{
    BufferStatus, BuildOptions, ConfigError, EmittedModel, Memory, OnlineAlgorithm, RunConfig,
    agree,
};
use crate::core::streaming::stream::Stream;
use crate::models::ocel::OCEL;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalOptions {
    /// Record a checkpoint every this many items (and after the last item).
    #[serde(default = "default_every")]
    pub every: u64,
    /// Run the unbounded reference run in lockstep.
    #[serde(default)]
    pub reference: bool,
    /// Include the models (and the reference models) in the checkpoints.
    #[serde(default)]
    pub models: bool,
}

fn default_every() -> u64 {
    1000
}

impl Default for EvalOptions {
    fn default() -> Self {
        Self {
            every: default_every(),
            reference: false,
            models: false,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Checkpoint {
    /// Items processed so far.
    pub position: u64,
    /// Time spent in the run's `step` since the previous checkpoint.
    pub step_nanos: u128,
    pub memory: Memory,
    pub buffers: Vec<BufferStatus>,
    pub models: Option<Vec<EmittedModel>>,
    pub reference_models: Option<Vec<EmittedModel>>,
    /// Whether the models equal the reference models (see [`EmittedModel::agrees_with`]).
    pub agrees: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Report {
    pub config: RunConfig,
    pub options: EvalOptions,
    pub items: usize,
    pub checkpoints: Vec<Checkpoint>,
}

/// The configuration of the unbounded reference run of `config`.
pub fn reference_config(config: &RunConfig) -> RunConfig {
    RunConfig {
        build: BuildOptions {
            buffers: Default::default(),
            unbounded: true,
            track_premature: false,
        },
        ..config.clone()
    }
}

/// Replays `ocel` through the run of `config` (and its reference run).
pub fn evaluate(
    ocel: &OCEL,
    config: &RunConfig,
    options: EvalOptions,
) -> Result<Report, ConfigError> {
    if options.every == 0 {
        return Err(ConfigError("checkpoints need every > 0".into()));
    }
    let mut run = algorithms::build(config)?;
    let mut reference = if options.reference {
        Some(algorithms::build(&reference_config(config))?)
    } else {
        None
    };
    let stream = Stream::from_ocel(ocel, run.stream_options());
    let mut checkpoints = Vec::new();
    let mut step_nanos = 0;
    for (i, item) in stream.items.iter().enumerate() {
        let start = Instant::now();
        run.step(item, &stream.symbols);
        step_nanos += start.elapsed().as_nanos();
        if let Some(reference) = reference.as_mut() {
            reference.step(item, &stream.symbols);
        }
        let position = i as u64 + 1;
        if position % options.every == 0 || i + 1 == stream.items.len() {
            checkpoints.push(checkpoint(
                run.as_ref(),
                reference.as_deref(),
                &stream,
                &options,
                std::mem::take(&mut step_nanos),
            ));
        }
    }
    Ok(Report {
        config: config.clone(),
        options,
        items: stream.items.len(),
        checkpoints,
    })
}

fn checkpoint(
    run: &dyn OnlineAlgorithm,
    reference: Option<&dyn OnlineAlgorithm>,
    stream: &Stream,
    options: &EvalOptions,
    step_nanos: u128,
) -> Checkpoint {
    let models = run.emit(&stream.symbols);
    let reference_models = reference.map(|r| r.emit(&stream.symbols));
    Checkpoint {
        position: run.position(),
        step_nanos,
        memory: run.memory(),
        buffers: run.buffers(),
        agrees: reference_models.as_ref().map(|r| agree(&models, r)),
        models: options.models.then_some(models),
        reference_models: reference_models.filter(|_| options.models),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::stream::replay::tests::ocel;

    fn log() -> OCEL {
        ocel(
            &[
                ("e1", "place", 0, &["o1"]),
                ("e2", "place", 1, &["o2"]),
                ("e3", "pay", 2, &["o1"]),
                ("e4", "pay", 3, &["o2"]),
            ],
            &[("o1", "order"), ("o2", "order")],
            &[],
        )
    }

    fn config(obj_capacity: usize) -> RunConfig {
        serde_json::from_value(serde_json::json!({
            "algorithm": "df",
            "buffers": { "obj": { "capacity": obj_capacity, "heuristic": { "name": "lru" } } },
            "track_premature": true,
        }))
        .unwrap()
    }

    #[test]
    fn checkpoints_every_k_items_and_at_the_end() {
        let options = EvalOptions {
            every: 3,
            ..EvalOptions::default()
        };
        let report = evaluate(&log(), &config(10), options).unwrap();
        let positions: Vec<_> = report.checkpoints.iter().map(|c| c.position).collect();
        assert_eq!(positions, [3, 4]);
        assert!(report.checkpoints[0].models.is_none());
    }

    #[test]
    fn reference_run_detects_the_loss_of_a_small_buffer() {
        let options = EvalOptions {
            every: 1,
            reference: true,
            models: true,
        };
        let large = evaluate(&log(), &config(10), options.clone()).unwrap();
        assert!(large.checkpoints.iter().all(|c| c.agrees == Some(true)));

        let small = evaluate(&log(), &config(1), options).unwrap();
        let last = small.checkpoints.last().unwrap();
        assert_eq!(last.agrees, Some(false));
        let obj = last.buffers.iter().find(|b| b.name == "obj").unwrap();
        assert_eq!(obj.stats.premature, Some(2));
    }
}
