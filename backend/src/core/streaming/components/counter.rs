use crate::core::streaming::framework::{Buffer, Key};

/// `ins(b, k, b[k] + 1)`, where `b[k] = 0` for a key that is not buffered. Returns the eviction.
pub fn inc<K: Key>(buffer: &mut Buffer<K, u64>, key: K) -> Option<(K, u64)> {
    let count = buffer.get(&key).copied().unwrap_or(0);
    buffer.ins(key, count + 1)
}

/// `del(b, k)` if `b[k] ≤ 1`, otherwise `ins(b, k, b[k] − 1)`. A decrement never evicts, since the
/// key is buffered whenever it is written.
pub fn dec<K: Key>(buffer: &mut Buffer<K, u64>, key: K) {
    match buffer.get(&key).copied() {
        None | Some(0..=1) => {
            buffer.delete(&key);
        }
        Some(count) => {
            buffer.ins(key, count - 1);
        }
    }
}
