import type { BufferStatus } from '~/types/streaming.types';

/** Fill level and eviction counts of the buffers of a run. */
const BufferMonitor = ({ buffers }: { buffers: BufferStatus[] }) => (
    <div className="flex flex-col gap-1">
        {buffers.map((buffer) => {
            const fill = buffer.capacity ? Math.min(100, (buffer.size / buffer.capacity) * 100) : 0;
            const { evictions, premature } = buffer.stats;
            return (
                <div key={buffer.name} className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between text-[10px]">
                        <span className="font-mono text-slate-600 truncate">{buffer.name}</span>
                        <span className="font-mono text-slate-500">
                            {buffer.size}
                            {buffer.capacity != null ? ` / ${buffer.capacity}` : ' (unbounded)'}
                        </span>
                    </div>
                    {buffer.capacity != null && (
                        <div className="w-full bg-slate-200 h-1 rounded-full overflow-hidden">
                            <div
                                className={`h-full ${fill >= 100 ? 'bg-amber-500' : 'bg-blue-500'}`}
                                style={{ width: `${fill}%` }}
                            />
                        </div>
                    )}
                    {(evictions > 0 || (premature ?? 0) > 0) && (
                        <p className="text-[9px] text-slate-400">
                            {evictions} evicted
                            {premature != null && (
                                <span className={premature > 0 ? 'text-red-500' : undefined}>
                                    {' '}
                                    · {premature} premature
                                </span>
                            )}
                        </p>
                    )}
                </div>
            );
        })}
    </div>
);

export default BufferMonitor;
