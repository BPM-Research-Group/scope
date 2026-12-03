//! The streaming directly-follows algorithm `A_df` (the directly-follows part of the online OCPT
//! miner): an object buffer plus activity, directly-follows, start and end counters. It emits the
//! OC-DFG of `models::dfg`.
//!
//! If `act`, `arc`, `start` and `end` never evict and no object is evicted prematurely, the model equals
//! the offline OC-DFG of the stream so far.

use rustc_hash::{FxHashMap, FxHashSet};

use crate::core::streaming::components::{DirectlyFollowsCounts, ObjectFact, ObjectState, oc_dfg};
use crate::core::streaming::eval::OfflineReference;
use crate::core::streaming::framework::{
    BufferStatus, BuildContext, ConfigError, ModelKind, OnlineBufferAlgorithm,
};
use crate::core::streaming::stream::StreamItem;
use crate::core::streaming::symbols::{Act, Obj, ObjType, Symbols};
use crate::models::dfg::OCDirectlyFollowsGraph;

pub struct DirectlyFollows {
    objects: ObjectState,
    counts: DirectlyFollowsCounts,
    facts: Vec<ObjectFact>,
}

impl OnlineBufferAlgorithm for DirectlyFollows {
    type Params = ();
    type Model = OCDirectlyFollowsGraph<'static>;

    const KEY: &'static str = "df";
    const LABEL: &'static str = "Directly-follows (A_df)";
    const DESCRIPTION: &'static str = "Activity, directly-follows, start and end counters per object type, \
        fed by an object buffer with the last activity of each object. Exact if the counters \
        never evict and no object is evicted prematurely.";
    const MODEL: ModelKind = ModelKind::Ocdfg;

    fn build(ctx: &mut BuildContext<'_>, _params: ()) -> Result<Self, ConfigError> {
        Ok(Self {
            objects: ObjectState::build(ctx)?,
            counts: DirectlyFollowsCounts::build(ctx)?,
            facts: Vec::new(),
        })
    }

    fn update(&mut self, item: &StreamItem) {
        let Some(event) = item.event() else {
            return;
        };
        self.facts.clear();
        self.objects.update(event, &mut self.facts);
        self.counts.update(&self.facts);
    }

    fn emit(&self, symbols: &Symbols) -> OCDirectlyFollowsGraph<'static> {
        self.counts.model(symbols)
    }

    fn buffers(&self) -> Vec<BufferStatus> {
        let mut buffers = self.objects.buffers();
        buffers.extend(self.counts.buffers());
        buffers
    }
}

impl OfflineReference for DirectlyFollows {
    fn offline(
        _params: &(),
        items: &[StreamItem],
        symbols: &Symbols,
    ) -> OCDirectlyFollowsGraph<'static> {
        let mut last: FxHashMap<Obj, (ObjType, Act)> = FxHashMap::default();
        let mut activities: FxHashMap<(ObjType, Act), u64> = FxHashMap::default();
        let mut arcs: FxHashMap<(Act, Act, ObjType), u64> = FxHashMap::default();
        let mut starts: FxHashSet<(ObjType, Act)> = FxHashSet::default();
        for event in items.iter().filter_map(StreamItem::event) {
            for o in event.typed_objects() {
                *activities
                    .entry((o.object_type, event.activity))
                    .or_default() += 1;
                match last.insert(o.obj, (o.object_type, event.activity)) {
                    Some((ot, previous)) => {
                        *arcs.entry((previous, event.activity, ot)).or_default() += 1
                    }
                    None => {
                        starts.insert((o.object_type, event.activity));
                    }
                }
            }
        }
        let ends: FxHashSet<(ObjType, Act)> = last.into_values().collect();
        oc_dfg(
            symbols,
            activities.into_iter().map(|((ot, a), n)| (ot, a, n)),
            arcs.into_iter().map(|((a, b, ot), n)| (a, b, ot, n)),
            starts,
            ends,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::eval::first_divergence;
    use crate::core::streaming::framework::{
        BufferConfig, BufferRun, BuildOptions, EmittedModel, HeuristicConfig, Memory,
        OnlineAlgorithm,
    };
    use crate::core::streaming::stream::replay::tests::ocel;
    use crate::core::streaming::stream::tests::event;
    use crate::core::streaming::stream::{Stream, StreamOptions};
    use crate::models::dfg::IndexLinkedOCEL;
    use rand::rngs::StdRng;
    use rand::{Rng, SeedableRng};

    /// A random stream over 4 activities, 2 object types and 12 objects.
    fn random_stream(seed: u64, length: usize) -> (Vec<StreamItem>, Symbols) {
        let mut rng = StdRng::seed_from_u64(seed);
        let mut symbols = Symbols::default();
        let items = (0..length)
            .map(|_| {
                let activity = ["a", "b", "c", "d"][rng.gen_range(0..4)];
                let objects: Vec<(String, &str)> = (0..rng.gen_range(1..4))
                    .map(|_| {
                        let o = rng.gen_range(0..12);
                        (format!("o{o}"), if o < 6 { "order" } else { "item" })
                    })
                    .collect();
                let objects: Vec<(&str, &str)> =
                    objects.iter().map(|(o, t)| (o.as_str(), *t)).collect();
                event(&mut symbols, activity, &objects)
            })
            .collect();
        (items, symbols)
    }

    #[test]
    fn unbounded_run_equals_offline_on_every_prefix() {
        let (items, symbols) = random_stream(1, 300);
        let options = BuildOptions {
            unbounded: true,
            ..BuildOptions::default()
        };
        let divergence =
            first_divergence::<DirectlyFollows>((), &options, &items, &symbols).unwrap();
        assert!(divergence.is_none(), "{divergence:?}");
        let run = BufferRun::<DirectlyFollows>::new((), &options).unwrap();
        assert_eq!(run.memory(), Memory::Unbounded);
    }

    #[test]
    fn small_buffers_diverge_from_offline() {
        let (items, symbols) = random_stream(1, 300);
        let options = BuildOptions {
            buffers: [(
                "obj".to_string(),
                BufferConfig::new(3, HeuristicConfig::named("fifo")),
            )]
            .into(),
            ..BuildOptions::default()
        };
        let divergence =
            first_divergence::<DirectlyFollows>((), &options, &items, &symbols).unwrap();
        assert!(divergence.is_some());
    }

    #[test]
    fn large_bounded_run_equals_offline() {
        let (items, symbols) = random_stream(2, 300);
        let mut run = BufferRun::<DirectlyFollows>::new((), &BuildOptions::default()).unwrap();
        run.feed(&items);
        let online = EmittedModel::new(ModelKind::Ocdfg, &run.model(&symbols));
        let offline = EmittedModel::new(
            ModelKind::Ocdfg,
            &DirectlyFollows::offline(&(), &items, &symbols),
        );
        assert!(online.agrees_with(&offline));
        // obj 500 + act 200 + arc 1000 + start 200 + end 200, each with a FIFO map of the same size
        assert_eq!(run.memory(), Memory::Bounded(2 * 2100));
    }

    #[test]
    fn unbounded_run_equals_the_ocdfg_of_flattened_logs() {
        let ocel = ocel(
            &[
                ("e1", "place", 0, &["o1", "i1", "i2"]),
                ("e2", "pick", 1, &["i1"]),
                ("e3", "place", 2, &["o2", "i3"]),
                ("e4", "pick", 3, &["i2"]),
                ("e5", "pay", 4, &["o1"]),
                ("e6", "ship", 5, &["o1", "i1", "i2"]),
                ("e7", "pick", 6, &["i3"]),
                ("e8", "pay", 7, &["o2"]),
            ],
            &[
                ("o1", "order"),
                ("o2", "order"),
                ("i1", "item"),
                ("i2", "item"),
                ("i3", "item"),
            ],
            &[],
        );
        let stream = Stream::from_ocel(&ocel, StreamOptions::EVENTS);
        let options = BuildOptions {
            unbounded: true,
            ..BuildOptions::default()
        };
        let mut run = BufferRun::<DirectlyFollows>::new((), &options).unwrap();
        run.feed(&stream.items);
        let online = EmittedModel::new(ModelKind::Ocdfg, &run.model(&stream.symbols));
        let offline = EmittedModel::new(
            ModelKind::Ocdfg,
            &OCDirectlyFollowsGraph::create_from_locel(&IndexLinkedOCEL::from_ocel(ocel)),
        );
        assert!(online.agrees_with(&offline), "{online:?}\n{offline:?}");
    }

    #[test]
    fn premature_eviction_creates_a_false_start() {
        let mut symbols = Symbols::default();
        let items = [
            event(&mut symbols, "place", &[("o1", "order")]),
            event(&mut symbols, "place", &[("o2", "order")]),
            event(&mut symbols, "pay", &[("o1", "order")]),
        ];
        let options = BuildOptions {
            buffers: [(
                "obj".to_string(),
                BufferConfig::new(1, HeuristicConfig::named("lru")),
            )]
            .into(),
            unbounded: false,
            track_premature: true,
        };
        let mut run = BufferRun::<DirectlyFollows>::new((), &options).unwrap();
        run.feed(&items);
        let model = run.model(&symbols);
        let orders = &model.object_type_to_dfg["order"];
        assert!(orders.start_activities.contains("pay"));
        assert!(orders.directly_follows_relations.is_empty());
        let obj = run.buffers().into_iter().find(|b| b.name == "obj").unwrap();
        assert_eq!(obj.stats.premature, Some(1));
    }
}
