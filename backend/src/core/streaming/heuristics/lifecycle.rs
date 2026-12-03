//! The lifecycle heuristic: the eviction idea of the online OCPT miner (Mühlmeyer et al., BPMW
//! 2026) for strictly bounded buffers.
//!
//! For a buffer whose values carry an object type `ot` and a last activity `a`, a full buffer
//! evicts the object that exceeds its expected lifetime the most:
//!
//! `h(b, (p_last, p_hist), i) = argmax_{o ∈ dom(b)} (i − p_last(o)) / life(b(o))`,
//!
//! ties broken by the least key. The expected lifetime `life(ot, a) ∈ [T_int + 1, T_max]` is short
//! if `a` often ends lifecycles of type `ot`, judged by the histogram `p_hist` of the lifecycles of
//! evicted objects.
//!
//! Private buffers: `p_last`, the position of the last insertion per buffered object (capacity of
//! the served buffer), and `p_hist: (ot, a) → count`, a buffer with capacity `c_hist` and LFU.
//! On eviction of `o`, `u` increments `p_hist` at the lifecycle of `o`. Deletions are not learnt
//! from: a deleted object was not forgotten because of its lifetime.

use rustc_hash::FxHashMap;
use serde::{Deserialize, Serialize};

use super::Lfu;
use crate::core::streaming::framework::{
    Buffer, BufferStatus, Clock, ContentView, Heuristic, Key, Lifecycle, PrivateMap,
};
use crate::core::streaming::symbols::ObjType;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct LifecycleParams {
    /// Inactivity (in items) an object can have in any case.
    pub t_int: u64,
    /// The longest expected lifetime (in items).
    pub t_max: u64,
    /// Capacity of the end-activity histogram.
    pub c_hist: usize,
    /// Width of the credible interval.
    pub z: f64,
}

impl Default for LifecycleParams {
    fn default() -> Self {
        Self {
            t_int: 200,
            t_max: 2000,
            c_hist: 100,
            z: 1.0,
        }
    }
}

impl LifecycleParams {
    pub fn validate(&self) -> Result<(), String> {
        if self.t_int >= self.t_max {
            return Err("lifecycle: t_int must be smaller than t_max".into());
        }
        if self.c_hist == 0 {
            return Err("lifecycle: c_hist must be at least 1".into());
        }
        if self.z <= 0.0 {
            return Err("lifecycle: z must be positive".into());
        }
        Ok(())
    }
}

/// `life(ot, a)`, given `n` completed lifecycles of type `ot`, of which `n_a` end with `a`.
///
/// The confidence `κ` is the lower bound of the Beta-binomial credible interval that `a` ends a
/// lifecycle of type `ot`.
pub fn expected_lifetime(n_a: u64, n: u64, params: &LifecycleParams) -> u64 {
    let (n_a, n) = (n_a as f64, n as f64);
    let pi = (n_a + 1.0) / (n + 2.0);
    let variance = (n_a + 1.0) * (n - n_a + 1.0) / ((n + 2.0).powi(2) * (n + 3.0));
    let kappa = (pi - params.z * variance.sqrt()).max(0.0);
    if kappa == 0.0 {
        return params.t_max;
    }
    if kappa >= 0.9999 {
        return params.t_int + 1;
    }
    let span = (params.t_max - params.t_int) as f64;
    params.t_int + (span * 0.95f64.powf(kappa / (1.0 - kappa))).ceil() as u64
}

pub struct LifecycleHeuristic<K: Key> {
    params: LifecycleParams,
    last: PrivateMap<K, u64>,
    histogram: Buffer<Lifecycle, u64>,
}

impl<K: Key> LifecycleHeuristic<K> {
    pub const NAME: &'static str = "lifecycle";

    pub fn new(params: LifecycleParams, capacity: Option<usize>, clock: Clock) -> Self {
        let c_hist = params.c_hist;
        Self {
            last: PrivateMap::new("last", capacity),
            // The histogram has its own keys (ot, a), so its LFU breaks ties in their order.
            histogram: Buffer::new(
                "histogram",
                Some(c_hist),
                Box::new(Lfu::new(Some(c_hist))),
                clock,
                None,
            ),
            params,
        }
    }

    /// `life(ot, a)` for the current histogram.
    pub fn life(&self, lifecycle: Lifecycle) -> u64 {
        let n = self
            .histogram
            .iter()
            .filter(|(l, _)| l.object_type == lifecycle.object_type)
            .map(|(_, &count)| count)
            .sum();
        let n_a = self.histogram.get(&lifecycle).copied().unwrap_or(0);
        expected_lifetime(n_a, n, &self.params)
    }
}

impl<K: Key> Heuristic<K> for LifecycleHeuristic<K> {
    fn name(&self) -> &'static str {
        Self::NAME
    }

    fn select(&mut self, content: &dyn ContentView<K>, position: u64) -> K {
        let mut totals: FxHashMap<ObjType, u64> = FxHashMap::default();
        for (lifecycle, &count) in self.histogram.iter() {
            *totals.entry(lifecycle.object_type).or_default() += count;
        }
        let mut lifetimes: FxHashMap<Lifecycle, u64> = FxHashMap::default();
        let mut best: Option<(f64, &K)> = None;
        for index in 0..content.len() {
            let key = content.key_at(index);
            let lifecycle = content
                .lifecycle_at(index)
                .expect("the lifecycle heuristic needs values with a lifecycle");
            let life = *lifetimes.entry(lifecycle).or_insert_with(|| {
                let n_a = self.histogram.get(&lifecycle).copied().unwrap_or(0);
                let n = totals.get(&lifecycle.object_type).copied().unwrap_or(0);
                expected_lifetime(n_a, n, &self.params)
            });
            let last = *self.last.get(key).expect("buffered key without position");
            let score = (position - last) as f64 / life as f64;
            let better = match best {
                None => true,
                Some((s, k)) => score > s || (score == s && key < k),
            };
            if better {
                best = Some((score, key));
            }
        }
        best.expect("select on an empty buffer").1.clone()
    }

    fn on_insert(&mut self, key: &K, _lifecycle: Option<Lifecycle>, position: u64) {
        self.last.set(key.clone(), position);
    }

    fn on_evict(&mut self, key: &K, lifecycle: Option<Lifecycle>, _position: u64) {
        self.last.remove(key);
        let lifecycle = lifecycle.expect("the lifecycle heuristic needs values with a lifecycle");
        let count = self.histogram.get(&lifecycle).copied().unwrap_or(0);
        self.histogram.ins(lifecycle, count + 1);
    }

    fn on_delete(&mut self, key: &K, _lifecycle: Option<Lifecycle>, _position: u64) {
        self.last.remove(key);
    }

    fn private_buffers(&self) -> Vec<BufferStatus> {
        vec![self.last.status(), self.histogram.status()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::streaming::framework::Memory;
    use crate::core::streaming::symbols::Act;

    fn lc(ot: u32, act: u32) -> Lifecycle {
        Lifecycle {
            object_type: ObjType(ot),
            activity: Act(act),
        }
    }

    fn lifecycle_of(value: &Lifecycle) -> Lifecycle {
        *value
    }

    #[test]
    fn lifetime_is_maximal_without_evidence_and_shrinks_with_it() {
        let params = LifecycleParams::default();
        let unknown = expected_lifetime(0, 0, &params);
        let likely_end = expected_lifetime(50, 50, &params);
        assert!(unknown > likely_end);
        assert!(likely_end > params.t_int);
        assert!(unknown <= params.t_max);
        assert_eq!(expected_lifetime(0, 50, &params), params.t_max);
    }

    #[test]
    fn evicts_the_most_overdue_object_and_learns_from_it() {
        let clock = Clock::new();
        let params = LifecycleParams {
            t_int: 2,
            t_max: 100,
            c_hist: 4,
            z: 1.0,
        };
        let heuristic = LifecycleHeuristic::new(params, Some(2), clock.clone());
        let mut b: Buffer<u32, Lifecycle> = Buffer::new(
            "obj",
            Some(2),
            Box::new(heuristic),
            clock.clone(),
            Some(lifecycle_of),
        );
        clock.advance();
        b.ins(1, lc(0, 0));
        clock.advance();
        b.ins(2, lc(0, 1));
        clock.advance();
        // Equal lifetimes without evidence: the object inactive for longer goes.
        assert_eq!(b.ins(3, lc(0, 0)), Some((1, lc(0, 0))));
        let status = b.status();
        let histogram = &status.private[1];
        assert_eq!(histogram.size, 1);
        // 2 + (2 for p_last) + (4 for the histogram + 4 for its LFU)
        assert_eq!(b.memory(), Memory::Bounded(12));
    }
}
