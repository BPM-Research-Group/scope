//! The streaming directly-follows algorithm `A_df` (the directly-follows part of the online OCPT
//! miner): an object buffer plus directly-follows, start and end counters.
//!
//! If `arc`, `start` and `end` never evict and no object is evicted prematurely, the model equals
//! the offline OC-DFG of the stream so far.

use rustc_hash::FxHashMap;

use crate::core::streaming::components::{DirectlyFollowsCounts, ObjectFact, ObjectState};
use crate::core::streaming::eval::OfflineReference;
use crate::core::streaming::framework::{
    BufferStatus, BuildContext, ConfigError, OnlineBufferAlgorithm,
};
use crate::core::streaming::models::OcDfg;
use crate::core::streaming::stream::StreamItem;
use crate::core::streaming::symbols::{Act, Obj, ObjType};

pub struct DirectlyFollows {
    objects: ObjectState,
    counts: DirectlyFollowsCounts,
    facts: Vec<ObjectFact>,
}

impl OnlineBufferAlgorithm for DirectlyFollows {
    type Params = ();
    type Model = OcDfg;

    const KEY: &'static str = "df";
    const LABEL: &'static str = "Directly-follows (A_df)";
    const DESCRIPTION: &'static str = "Directly-follows, start and end counters per object type, \
        fed by an object buffer with the last activity of each object. Exact if the counters \
        never evict and no object is evicted prematurely.";
    const MODEL_LABEL: &'static str = "OC-DFG";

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

    fn emit(&self) -> OcDfg {
        self.counts.model()
    }

    fn buffers(&self) -> Vec<BufferStatus> {
        let mut buffers = self.objects.buffers();
        buffers.extend(self.counts.buffers());
        buffers
    }
}

impl OfflineReference for DirectlyFollows {
    fn offline(_params: &(), items: &[StreamItem]) -> OcDfg {
        let mut last: FxHashMap<Obj, (ObjType, Act)> = FxHashMap::default();
        let mut arcs: FxHashMap<(Act, Act, ObjType), u64> = FxHashMap::default();
        let mut starts: FxHashMap<(ObjType, Act), u64> = FxHashMap::default();
        for event in items.iter().filter_map(StreamItem::event) {
            for o in event.typed_objects() {
                match last.insert(o.obj, (o.object_type, event.activity)) {
                    Some((ot, previous)) => {
                        *arcs.entry((previous, event.activity, ot)).or_default() += 1
                    }
                    None => *starts.entry((o.object_type, event.activity)).or_default() += 1,
                }
            }
        }
        let mut ends: FxHashMap<(ObjType, Act), u64> = FxHashMap::default();
        for &(ot, a) in last.values() {
            *ends.entry((ot, a)).or_default() += 1;
        }
        OcDfg::new(
            arcs.into_iter().map(|((a, b, ot), n)| (a, b, ot, n)),
            starts.into_iter().map(|((ot, a), n)| (ot, a, n)),
            ends.into_iter().map(|((ot, a), n)| (ot, a, n)),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::eval::first_divergence;
    use crate::core::streaming::framework::{
        BufferConfig, BufferRun, BuildOptions, HeuristicConfig, Memory, OnlineAlgorithm,
    };
    use crate::core::streaming::stream::tests::event;
    use crate::core::streaming::symbols::Symbols;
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
        let (items, _) = random_stream(1, 300);
        let options = BuildOptions {
            unbounded: true,
            ..BuildOptions::default()
        };
        let divergence = first_divergence::<DirectlyFollows>((), &options, &items).unwrap();
        assert!(divergence.is_none(), "{divergence:?}");
        let run = BufferRun::<DirectlyFollows>::new((), &options).unwrap();
        assert_eq!(run.memory(), Memory::Unbounded);
    }

    #[test]
    fn small_buffers_diverge_from_offline() {
        let (items, _) = random_stream(1, 300);
        let options = BuildOptions {
            buffers: [(
                "obj".to_string(),
                BufferConfig::new(3, HeuristicConfig::named("fifo")),
            )]
            .into(),
            ..BuildOptions::default()
        };
        let divergence = first_divergence::<DirectlyFollows>((), &options, &items).unwrap();
        assert!(divergence.is_some());
    }

    #[test]
    fn large_bounded_run_equals_offline() {
        let (items, _) = random_stream(2, 300);
        let mut run = BufferRun::<DirectlyFollows>::new((), &BuildOptions::default()).unwrap();
        run.feed(&items);
        assert_eq!(run.model(), DirectlyFollows::offline(&(), &items));
        // obj 500 + arc 1000 + start 200 + end 200, each with a FIFO map of the same size
        assert_eq!(run.memory(), Memory::Bounded(2 * 1900));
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
        let pay = symbols.find_activity("pay").unwrap();
        assert!(run.model().starts.iter().any(|&(_, a, _)| a == pay));
        assert!(run.model().arcs.is_empty());
        let obj = run.buffers().into_iter().find(|b| b.name == "obj").unwrap();
        assert_eq!(obj.stats.premature, Some(1));
    }
}
