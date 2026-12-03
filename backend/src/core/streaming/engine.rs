//! The replay engine: replays an OCEL as one stream through several runs at once.
//!
//! Every run (a buffer algorithm or the OCPT miner) is built from a [`RunConfig`] and receives the
//! same items in the same order. A run can have an unbounded reference run in lockstep, whose
//! models are sent along for comparison. Models are emitted per run at most every
//! `emit_interval_ms` (and less often for runs whose `emit` is expensive), and once at the end.
//!
//! The engine is synchronous: [`Engine::run`] sleeps to pace the replay and polls a command
//! channel to pause, resume or stop. Callers run it on a blocking thread.

use std::sync::mpsc::{Receiver, RecvTimeoutError, TryRecvError};
use std::time::{Duration, Instant};

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};

use super::algorithms;
use super::eval::lockstep::reference_config;
use super::framework::{
    BufferStatus, ConfigError, EmittedModel, Memory, ModelKind, OnlineAlgorithm, RunConfig, agree,
};
use super::stream::{Stream, StreamItem, StreamOptions};
use crate::models::ocel::OCEL;

/// How the replay is paced.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReplayOptions {
    /// Wall-clock seconds for replaying the whole log (scaled by event time); 0 replays as fast as
    /// possible.
    #[serde(default = "default_duration")]
    pub duration_seconds: f64,
    /// Minimum time between two emissions of a run.
    #[serde(default = "default_emit_interval")]
    pub emit_interval_ms: u64,
}

fn default_duration() -> f64 {
    60.0
}

fn default_emit_interval() -> u64 {
    250
}

impl Default for ReplayOptions {
    fn default() -> Self {
        Self {
            duration_seconds: default_duration(),
            emit_interval_ms: default_emit_interval(),
        }
    }
}

/// A run of a session.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunRequest {
    /// Chosen by the client (e.g. a pipeline node id); updates carry it.
    pub id: String,
    pub config: RunConfig,
    /// Also run the unbounded reference run and send its models.
    #[serde(default)]
    pub reference: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SessionRequest {
    pub runs: Vec<RunRequest>,
    #[serde(default)]
    pub replay: ReplayOptions,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case", tag = "command")]
pub enum Command {
    Pause,
    Resume,
    Stop,
}

#[derive(Clone, Debug, Serialize)]
pub struct RunInfo {
    pub id: String,
    pub algorithm: String,
    pub model_kinds: Vec<ModelKind>,
    pub reference: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct RunUpdate {
    pub run_id: String,
    /// Items processed by the run.
    pub position: u64,
    /// Event time of the last processed item.
    pub time: Option<DateTime<FixedOffset>>,
    pub models: Vec<EmittedModel>,
    pub reference_models: Option<Vec<EmittedModel>>,
    pub agrees: Option<bool>,
    pub memory: Memory,
    pub buffers: Vec<BufferStatus>,
    /// Wall-clock time spent in the run's `step` so far.
    pub step_millis: f64,
    pub is_last: bool,
}

/// What the engine reports.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "snake_case", tag = "type")]
pub enum Message {
    Started {
        total: usize,
        first_time: Option<DateTime<FixedOffset>>,
        last_time: Option<DateTime<FixedOffset>>,
        runs: Vec<RunInfo>,
    },
    Update(RunUpdate),
    Paused {
        position: usize,
    },
    Resumed,
    Finished {
        position: usize,
        stopped: bool,
    },
}

struct EngineRun {
    id: String,
    run: Box<dyn OnlineAlgorithm>,
    reference: Option<Box<dyn OnlineAlgorithm>>,
    step_time: Duration,
    last_emit: Option<Instant>,
    emit_cost: Duration,
}

pub struct Engine {
    stream: Stream,
    runs: Vec<EngineRun>,
    options: ReplayOptions,
}

impl Engine {
    /// Builds the runs and replays `ocel` with the union of their stream options.
    pub fn new(ocel: &OCEL, request: SessionRequest) -> Result<Self, ConfigError> {
        if request.runs.is_empty() {
            return Err(ConfigError("a session needs at least one run".into()));
        }
        let mut runs = Vec::new();
        let mut stream_options = StreamOptions {
            events: false,
            o2o_updates: false,
        };
        for request in &request.runs {
            let run = algorithms::build(&request.config)
                .map_err(|e| ConfigError(format!("{}: {}", request.id, e.0)))?;
            let options = run.stream_options();
            stream_options.events |= options.events;
            stream_options.o2o_updates |= options.o2o_updates;
            let reference = if request.reference {
                Some(algorithms::build(&reference_config(&request.config))?)
            } else {
                None
            };
            runs.push(EngineRun {
                id: request.id.clone(),
                run,
                reference,
                step_time: Duration::ZERO,
                last_emit: None,
                emit_cost: Duration::ZERO,
            });
        }
        Ok(Self {
            stream: Stream::from_ocel(ocel, stream_options),
            runs,
            options: request.replay,
        })
    }

    pub fn total(&self) -> usize {
        self.stream.items.len()
    }

    /// Replays the stream. `send` returns `false` when nobody listens any more, which stops the
    /// replay like [`Command::Stop`].
    pub fn run(mut self, commands: Receiver<Command>, mut send: impl FnMut(Message) -> bool) {
        let items = std::mem::take(&mut self.stream.items);
        let first_time = items.first().map(|i| i.time);
        let last_time = items.last().map(|i| i.time);
        let started = send(Message::Started {
            total: items.len(),
            first_time,
            last_time,
            runs: self
                .runs
                .iter()
                .map(|r| RunInfo {
                    id: r.id.clone(),
                    algorithm: r.run.key().to_string(),
                    model_kinds: r.run.model_kinds(),
                    reference: r.reference.is_some(),
                })
                .collect(),
        });
        if !started {
            return;
        }
        let span = match (first_time, last_time) {
            (Some(a), Some(b)) => (b - a).num_milliseconds().max(0) as f64,
            _ => 0.0,
        };
        // Wall-clock milliseconds per event-time millisecond.
        let factor = if span > 0.0 {
            self.options.duration_seconds.max(0.0) * 1000.0 / span
        } else {
            0.0
        };
        let interval = Duration::from_millis(self.options.emit_interval_ms);
        let mut clock = PausableClock::new();

        for (i, item) in items.iter().enumerate() {
            if factor > 0.0 {
                let due = Duration::from_secs_f64(
                    (item.time - first_time.unwrap()).num_milliseconds() as f64 * factor / 1000.0,
                );
                match wait_until(&mut clock, due, &commands, &mut send, i) {
                    Flow::Continue => {}
                    Flow::Stop => return self.finish(&items, i, true, &mut send),
                }
            } else {
                match poll(&mut clock, &commands, &mut send, i) {
                    Flow::Continue => {}
                    Flow::Stop => return self.finish(&items, i, true, &mut send),
                }
            }
            for run in &mut self.runs {
                let start = Instant::now();
                run.run.step(item, &self.stream.symbols);
                run.step_time += start.elapsed();
                if let Some(reference) = run.reference.as_mut() {
                    reference.step(item, &self.stream.symbols);
                }
            }
            for run in &mut self.runs {
                let due = run
                    .last_emit
                    .is_none_or(|t| t.elapsed() >= interval.max(run.emit_cost * 4));
                if due
                    && !send(Message::Update(update(
                        run,
                        &self.stream,
                        Some(item.time),
                        false,
                    )))
                {
                    return;
                }
            }
        }
        let total = items.len();
        self.finish(&items, total, false, &mut send);
    }

    /// Sends the final models of every run, then [`Message::Finished`].
    fn finish(
        mut self,
        items: &[StreamItem],
        position: usize,
        stopped: bool,
        send: &mut impl FnMut(Message) -> bool,
    ) {
        let time = position.checked_sub(1).map(|i| items[i].time);
        for run in &mut self.runs {
            if !send(Message::Update(update(run, &self.stream, time, true))) {
                return;
            }
        }
        send(Message::Finished { position, stopped });
    }
}

fn update(
    run: &mut EngineRun,
    stream: &Stream,
    time: Option<DateTime<FixedOffset>>,
    is_last: bool,
) -> RunUpdate {
    let start = Instant::now();
    let models = run.run.emit(&stream.symbols);
    let reference_models = run.reference.as_ref().map(|r| r.emit(&stream.symbols));
    run.emit_cost = start.elapsed();
    run.last_emit = Some(Instant::now());
    RunUpdate {
        run_id: run.id.clone(),
        position: run.run.position(),
        time,
        agrees: reference_models.as_ref().map(|r| agree(&models, r)),
        models,
        reference_models,
        memory: run.run.memory(),
        buffers: run.run.buffers(),
        step_millis: run.step_time.as_secs_f64() * 1000.0,
        is_last,
    }
}

enum Flow {
    Continue,
    Stop,
}

/// Wall-clock time of the replay without the time spent paused.
struct PausableClock {
    start: Instant,
    paused: Duration,
}

impl PausableClock {
    fn new() -> Self {
        Self {
            start: Instant::now(),
            paused: Duration::ZERO,
        }
    }

    fn elapsed(&self) -> Duration {
        self.start.elapsed().saturating_sub(self.paused)
    }
}

/// Handles pending commands without waiting.
fn poll(
    clock: &mut PausableClock,
    commands: &Receiver<Command>,
    send: &mut impl FnMut(Message) -> bool,
    position: usize,
) -> Flow {
    loop {
        match commands.try_recv() {
            Ok(command) => {
                if let Flow::Stop = handle(command, clock, commands, send, position) {
                    return Flow::Stop;
                }
            }
            Err(TryRecvError::Empty) => return Flow::Continue,
            // Without a controller the replay runs to the end.
            Err(TryRecvError::Disconnected) => return Flow::Continue,
        }
    }
}

/// Sleeps until the replay clock reaches `due`, handling commands meanwhile.
fn wait_until(
    clock: &mut PausableClock,
    due: Duration,
    commands: &Receiver<Command>,
    send: &mut impl FnMut(Message) -> bool,
    position: usize,
) -> Flow {
    loop {
        let now = clock.elapsed();
        if now >= due {
            return poll(clock, commands, send, position);
        }
        match commands.recv_timeout((due - now).min(Duration::from_millis(50))) {
            Ok(command) => {
                if let Flow::Stop = handle(command, clock, commands, send, position) {
                    return Flow::Stop;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => std::thread::sleep(due - now),
        }
    }
}

fn handle(
    command: Command,
    clock: &mut PausableClock,
    commands: &Receiver<Command>,
    send: &mut impl FnMut(Message) -> bool,
    position: usize,
) -> Flow {
    match command {
        Command::Stop => Flow::Stop,
        Command::Resume => Flow::Continue,
        Command::Pause => {
            if !send(Message::Paused { position }) {
                return Flow::Stop;
            }
            let paused = Instant::now();
            loop {
                match commands.recv() {
                    Ok(Command::Resume) => {
                        clock.paused += paused.elapsed();
                        return if send(Message::Resumed) {
                            Flow::Continue
                        } else {
                            Flow::Stop
                        };
                    }
                    Ok(Command::Pause) => {}
                    Ok(Command::Stop) | Err(_) => return Flow::Stop,
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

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

    fn request(json: serde_json::Value) -> SessionRequest {
        serde_json::from_value(json).unwrap()
    }

    fn replay(request: SessionRequest, commands: &[Command]) -> Vec<Message> {
        let engine = Engine::new(&log(), request).unwrap();
        let (tx, rx) = mpsc::channel();
        for &command in commands {
            tx.send(command).unwrap();
        }
        let mut messages = Vec::new();
        engine.run(rx, |m| {
            messages.push(m);
            true
        });
        messages
    }

    fn updates(messages: &[Message], run: &str) -> Vec<RunUpdate> {
        messages
            .iter()
            .filter_map(|m| match m {
                Message::Update(u) if u.run_id == run => Some(u.clone()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn runs_both_approaches_on_one_stream() {
        let messages = replay(
            request(serde_json::json!({
                "runs": [
                    { "id": "df", "config": { "algorithm": "df" }, "reference": true },
                    { "id": "ocpt", "config": { "algorithm": "ocpt" } },
                ],
                "replay": { "duration_seconds": 0, "emit_interval_ms": 0 },
            })),
            &[],
        );
        assert!(matches!(messages[0], Message::Started { total: 4, .. }));
        assert!(matches!(
            messages.last(),
            Some(Message::Finished {
                position: 4,
                stopped: false
            })
        ));
        let df = updates(&messages, "df");
        let last = df.last().unwrap();
        assert!(last.is_last);
        assert_eq!(last.position, 4);
        assert_eq!(last.agrees, Some(true));
        let ocpt = updates(&messages, "ocpt");
        let kinds: Vec<_> = ocpt.last().unwrap().models.iter().map(|m| m.kind).collect();
        assert_eq!(kinds, [ModelKind::Ocdfg, ModelKind::Ocpt]);
    }

    #[test]
    fn stops_on_command_and_still_sends_the_last_models() {
        let messages = replay(
            request(serde_json::json!({
                "runs": [{ "id": "df", "config": { "algorithm": "df" } }],
                "replay": { "duration_seconds": 0 },
            })),
            &[Command::Stop],
        );
        assert!(matches!(
            messages.last(),
            Some(Message::Finished {
                position: 0,
                stopped: true
            })
        ));
        assert!(updates(&messages, "df").last().unwrap().is_last);
    }

    #[test]
    fn rejects_invalid_runs() {
        let invalid = request(serde_json::json!({
            "runs": [{ "id": "x", "config": { "algorithm": "nope" } }],
        }));
        assert!(Engine::new(&log(), invalid).is_err());
        assert!(Engine::new(&log(), SessionRequest::default()).is_err());
    }
}
