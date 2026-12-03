//! Debugging aid: compare a buffer algorithm with an offline computation of its model on every
//! prefix of a stream. Quadratic in the stream length; meant for small streams in tests and while
//! developing an algorithm.

use crate::core::streaming::framework::{
    BufferRun, BuildOptions, ConfigError, EmittedModel, OnlineBufferAlgorithm,
};
use crate::core::streaming::stream::StreamItem;
use crate::core::streaming::symbols::Symbols;

/// An algorithm whose model can also be computed offline from a finite prefix.
pub trait OfflineReference: OnlineBufferAlgorithm {
    /// The model the algorithm should emit after `items` if no buffer evicts.
    fn offline(params: &Self::Params, items: &[StreamItem], symbols: &Symbols) -> Self::Model;
}

/// The first prefix on which the online and the offline model differ.
#[derive(Debug)]
pub struct Divergence {
    /// The length of the prefix.
    pub position: usize,
    pub online: EmittedModel,
    pub offline: EmittedModel,
}

/// Runs `A` with `options` and compares it with [`OfflineReference::offline`] after every item
/// (see [`EmittedModel::agrees_with`]).
pub fn first_divergence<A: OfflineReference>(
    params: A::Params,
    options: &BuildOptions,
    items: &[StreamItem],
    symbols: &Symbols,
) -> Result<Option<Divergence>, ConfigError>
where
    A::Params: Clone,
{
    let mut run = BufferRun::<A>::new(params.clone(), options)?;
    for (i, item) in items.iter().enumerate() {
        run.update(item);
        let online = EmittedModel::new(A::MODEL, &run.model(symbols));
        let offline = EmittedModel::new(A::MODEL, &A::offline(&params, &items[..=i], symbols));
        if !online.agrees_with(&offline) {
            return Ok(Some(Divergence {
                position: i + 1,
                online,
                offline,
            }));
        }
    }
    Ok(None)
}
