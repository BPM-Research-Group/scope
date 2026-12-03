//! Debugging aid: compare a buffer algorithm with an offline computation of its model on every
//! prefix of a stream. Quadratic in the stream length; meant for small streams in tests and while
//! developing an algorithm.

use std::fmt::Debug;

use crate::core::streaming::framework::{
    BufferRun, BuildOptions, ConfigError, OnlineBufferAlgorithm,
};
use crate::core::streaming::stream::StreamItem;

/// An algorithm whose model can also be computed offline from a finite prefix.
pub trait OfflineReference: OnlineBufferAlgorithm<Model: PartialEq + Debug> {
    /// The model the algorithm should emit after `items` if no buffer evicts.
    fn offline(params: &Self::Params, items: &[StreamItem]) -> Self::Model;
}

/// The first prefix on which the online and the offline model differ.
#[derive(Debug)]
pub struct Divergence<M> {
    /// The length of the prefix.
    pub position: usize,
    pub online: M,
    pub offline: M,
}

/// Runs `A` with `options` and compares it with [`OfflineReference::offline`] after every item.
pub fn first_divergence<A: OfflineReference>(
    params: A::Params,
    options: &BuildOptions,
    items: &[StreamItem],
) -> Result<Option<Divergence<A::Model>>, ConfigError>
where
    A::Params: Clone,
{
    let mut run = BufferRun::<A>::new(params.clone(), options)?;
    for (i, item) in items.iter().enumerate() {
        run.update(item);
        let online = run.model();
        let offline = A::offline(&params, &items[..=i]);
        if online != offline {
            return Ok(Some(Divergence {
                position: i + 1,
                online,
                offline,
            }));
        }
    }
    Ok(None)
}
