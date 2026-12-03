import { Input } from '~/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '~/components/ui/select';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '~/components/ui/tooltip';
import ParamsForm from '~/components/explore/streaming/ParamsForm';
import type { BufferConfig, BufferInfo, HeuristicInfo } from '~/types/streaming.types';

interface BufferSettingsProps {
    buffers: BufferInfo[];
    heuristics: HeuristicInfo[];
    config: Record<string, BufferConfig>;
    onChange: (config: Record<string, BufferConfig>) => void;
    disabled?: boolean;
}

/** Capacity and replacement heuristic (with its parameters) of every buffer of an algorithm. */
const BufferSettings = ({ buffers, heuristics, config, onChange, disabled }: BufferSettingsProps) => (
    <TooltipProvider delayDuration={200}>
        <div className="flex flex-col gap-2">
            {buffers.map((buffer) => {
                const current = config[buffer.name] ?? {
                    capacity: buffer.default_capacity,
                    heuristic: { name: 'fifo' },
                };
                const set = (next: BufferConfig) => onChange({ ...config, [buffer.name]: next });
                const heuristic = heuristics.find((h) => h.name === current.heuristic.name);
                return (
                    <div
                        key={buffer.name}
                        className="flex flex-col gap-1 bg-white rounded border border-slate-100 p-1.5"
                    >
                        <div className="flex items-center gap-1">
                            <Tooltip>
                                <TooltipTrigger asChild>
                                    <span className="text-[10px] font-mono font-semibold text-slate-700 flex-1 truncate cursor-help">
                                        {buffer.name}
                                        {buffer.holds_model && <span className="text-blue-500"> ●</span>}
                                    </span>
                                </TooltipTrigger>
                                <TooltipContent className="max-w-[240px] text-xs">
                                    <p>{buffer.description}</p>
                                    <p className="mt-1 font-mono text-[10px]">
                                        {buffer.key} → {buffer.value}
                                    </p>
                                    {buffer.holds_model && (
                                        <p className="mt-1">● The emitted model reads this buffer.</p>
                                    )}
                                </TooltipContent>
                            </Tooltip>
                            <Input
                                type="number"
                                min={1}
                                className="nodrag h-6 w-16 text-[10px] px-1 py-0 text-right"
                                value={current.capacity}
                                disabled={disabled}
                                onChange={(e) => set({ ...current, capacity: Math.max(1, Number(e.target.value)) })}
                            />
                            <Select
                                value={current.heuristic.name}
                                disabled={disabled}
                                onValueChange={(name) => {
                                    const info = heuristics.find((h) => h.name === name);
                                    set({ ...current, heuristic: { name, params: info?.default_params ?? undefined } });
                                }}
                            >
                                <SelectTrigger className="nodrag h-6 w-24 text-[10px] px-1.5">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {heuristics.map((h) => (
                                        <SelectItem
                                            key={h.name}
                                            value={h.name}
                                            disabled={h.needs_lifecycle && !buffer.lifecycle}
                                            className="text-xs"
                                        >
                                            {h.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        {heuristic && heuristic.default_params != null && (
                            <div className="pl-2">
                                <ParamsForm
                                    value={current.heuristic.params ?? heuristic.default_params}
                                    disabled={disabled}
                                    onChange={(params) =>
                                        set({ ...current, heuristic: { ...current.heuristic, params } })
                                    }
                                />
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    </TooltipProvider>
);

export default BufferSettings;
