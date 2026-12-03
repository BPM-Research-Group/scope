//! Runs: an algorithm processing a stream item by item.
//!
//! [`OnlineAlgorithm`] is the interface the replay and the evaluation use. It is implemented by
//! [`BufferRun`] for every [`OnlineBufferAlgorithm`] and by adapters for online algorithms outside
//! the framework (e.g. the unbounded online OCPT miner).

use serde::{Deserialize, Serialize};

use super::algorithm::{BufferInfo, BuildContext, BuildOptions, OnlineBufferAlgorithm};
use super::{BufferStatus, Clock, ConfigError, EmittedModel, Memory, ModelKind};
use crate::core::streaming::stream::{StreamItem, StreamOptions};
use crate::core::streaming::symbols::Symbols;

/// The configuration of one run: algorithm, its parameters, and its buffers.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunConfig {
    pub algorithm: String,
    #[serde(default)]
    pub params: serde_json::Value,
    #[serde(flatten)]
    pub build: BuildOptions,
    /// The item kinds to replay; the algorithm's own by default.
    #[serde(default)]
    pub stream: Option<StreamOptions>,
}

/// An online algorithm as a run sees it.
pub trait OnlineAlgorithm: Send {
    fn key(&self) -> &'static str;

    /// The item kinds the run should receive.
    fn stream_options(&self) -> StreamOptions;

    /// Processes the next item. `symbols` is only for adapters of algorithms that work on names.
    fn step(&mut self, item: &StreamItem, symbols: &Symbols);

    /// The position of the last processed item (0 before the first).
    fn position(&self) -> u64;

    /// The kinds of the models [`emit`](Self::emit) returns, in that order.
    fn model_kinds(&self) -> Vec<ModelKind>;

    /// The current models.
    fn emit(&self, symbols: &Symbols) -> Vec<EmittedModel>;

    /// The buffers, for monitoring; empty for algorithms outside the framework.
    fn buffers(&self) -> Vec<BufferStatus>;

    /// The memory bound, or `Unbounded`.
    fn memory(&self) -> Memory {
        let buffers = self.buffers();
        if buffers.is_empty() {
            return Memory::Unbounded;
        }
        buffers.iter().map(BufferStatus::memory).sum()
    }
}

/// A run of an [`OnlineBufferAlgorithm`].
pub struct BufferRun<A: OnlineBufferAlgorithm> {
    clock: Clock,
    algorithm: A,
    infos: Vec<BufferInfo>,
    stream: StreamOptions,
}

impl<A: OnlineBufferAlgorithm> BufferRun<A> {
    /// Creates a run with typed parameters.
    pub fn new(params: A::Params, options: &BuildOptions) -> Result<Self, ConfigError> {
        let clock = Clock::new();
        let mut ctx = BuildContext::new(options, clock.clone());
        let algorithm = A::build(&mut ctx, params)?;
        let infos = ctx.finish()?;
        Ok(Self {
            clock,
            algorithm,
            infos,
            stream: A::STREAM,
        })
    }

    /// Creates a run from a JSON configuration.
    pub fn from_config(config: &RunConfig) -> Result<Self, ConfigError> {
        if config.algorithm != A::KEY {
            return Err(ConfigError(format!(
                "configuration for {}, not {}",
                config.algorithm,
                A::KEY
            )));
        }
        let params: A::Params = if config.params.is_null() {
            A::Params::default()
        } else {
            serde_json::from_value(config.params.clone())
                .map_err(|e| ConfigError(format!("{}: {e}", A::KEY)))?
        };
        let mut run = Self::new(params, &config.build)?;
        if let Some(stream) = config.stream {
            run.stream = stream;
        }
        Ok(run)
    }

    pub fn algorithm(&self) -> &A {
        &self.algorithm
    }

    /// The declared buffers with their full names.
    pub fn buffer_infos(&self) -> &[BufferInfo] {
        &self.infos
    }

    pub fn model(&self, symbols: &Symbols) -> A::Model {
        self.algorithm.emit(symbols)
    }

    /// Processes the next item.
    pub fn update(&mut self, item: &StreamItem) {
        self.clock.advance();
        self.algorithm.update(item);
    }

    pub fn feed<'i>(&mut self, items: impl IntoIterator<Item = &'i StreamItem>) {
        for item in items {
            self.update(item);
        }
    }
}

impl<A: OnlineBufferAlgorithm> OnlineAlgorithm for BufferRun<A> {
    fn key(&self) -> &'static str {
        A::KEY
    }

    fn stream_options(&self) -> StreamOptions {
        self.stream
    }

    fn step(&mut self, item: &StreamItem, _symbols: &Symbols) {
        self.update(item);
    }

    fn position(&self) -> u64 {
        self.clock.position()
    }

    fn model_kinds(&self) -> Vec<ModelKind> {
        vec![A::MODEL]
    }

    fn emit(&self, symbols: &Symbols) -> Vec<EmittedModel> {
        vec![EmittedModel::new(A::MODEL, &self.algorithm.emit(symbols))]
    }

    fn buffers(&self) -> Vec<BufferStatus> {
        self.algorithm.buffers()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::{Buffer, BufferConfig, BufferSpec, HeuristicConfig};
    use crate::core::streaming::symbols::Act;

    /// Counts activities in one buffer, inside a scope "count".
    struct Counter {
        counts: Buffer<Act, u64>,
    }

    type Counts = Vec<(String, u64)>;

    impl OnlineBufferAlgorithm for Counter {
        type Params = ();
        type Model = Counts;
        const KEY: &'static str = "counter";
        const LABEL: &'static str = "Counter";
        const DESCRIPTION: &'static str = "Counts activities.";
        const MODEL: ModelKind = ModelKind::Ocdfg;

        fn build(ctx: &mut BuildContext<'_>, _params: ()) -> Result<Self, ConfigError> {
            let counts = ctx.scope("count", |ctx| {
                ctx.buffer(
                    BufferSpec::new("acts", "activity counts")
                        .capacity(2)
                        .holds_model(),
                )
            })?;
            Ok(Self { counts })
        }

        fn update(&mut self, item: &StreamItem) {
            if let Some(event) = item.event() {
                let n = self.counts.get(&event.activity).copied().unwrap_or(0);
                self.counts.ins(event.activity, n + 1);
            }
        }

        fn emit(&self, symbols: &Symbols) -> Counts {
            let mut counts: Counts = self
                .counts
                .iter()
                .map(|(a, n)| (symbols.activity(*a).to_string(), *n))
                .collect();
            counts.sort();
            counts
        }

        fn buffers(&self) -> Vec<BufferStatus> {
            vec![self.counts.status()]
        }
    }

    fn config(json: serde_json::Value) -> RunConfig {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn buffers_are_scoped_and_configured() {
        let run = BufferRun::<Counter>::from_config(&config(serde_json::json!({
            "algorithm": "counter",
            "buffers": { "count.acts": { "capacity": 5, "heuristic": { "name": "lru" } } }
        })))
        .unwrap();
        assert_eq!(run.buffer_infos()[0].name, "count.acts");
        let status = &run.buffers()[0];
        assert_eq!(
            (status.capacity, status.heuristic.as_deref()),
            (Some(5), Some("lru"))
        );
        assert_eq!(run.memory(), Memory::Bounded(10));
    }

    #[test]
    fn unknown_buffers_and_algorithms_are_rejected() {
        let wrong_buffer = config(serde_json::json!({
            "algorithm": "counter",
            "buffers": { "acts": { "capacity": 5 } }
        }));
        assert!(BufferRun::<Counter>::from_config(&wrong_buffer).is_err());
        let wrong_algorithm = config(serde_json::json!({ "algorithm": "df" }));
        assert!(BufferRun::<Counter>::from_config(&wrong_algorithm).is_err());
    }

    #[test]
    fn unbounded_runs_never_evict() {
        let options = BuildOptions {
            buffers: [(
                "count.acts".to_string(),
                BufferConfig::new(1, HeuristicConfig::named("fifo")),
            )]
            .into(),
            unbounded: true,
            track_premature: false,
        };
        let mut run = BufferRun::<Counter>::new((), &options).unwrap();
        let mut symbols = Symbols::default();
        let items: Vec<StreamItem> = ["a", "b", "c"]
            .iter()
            .map(|name| crate::core::streaming::stream::tests::event(&mut symbols, name, &[]))
            .collect();
        run.feed(&items);
        assert_eq!(run.position(), 3);
        assert_eq!(run.model(&symbols).len(), 3);
        assert_eq!(run.memory(), Memory::Unbounded);
    }
}
