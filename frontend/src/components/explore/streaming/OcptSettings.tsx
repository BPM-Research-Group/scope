import { useState } from 'react';
import { ChevronDown, ChevronRight, HelpCircle } from 'lucide-react';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { Switch } from '~/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '~/components/ui/tooltip';

/** `OcptMinerParams` of the backend. */
export interface OcptParams {
    free_memory: boolean;
    use_heuristics: boolean;
    heuristics: {
        cleanup_interval: number;
        max_inactive_events: number;
        end_hint_timeout: number;
        min_end_histogram_samples: number;
        end_probability_threshold: number;
        use_unified_heuristics: boolean;
    };
}

export const DEFAULT_OCPT_PARAMS: OcptParams = {
    free_memory: true,
    use_heuristics: false,
    heuristics: {
        cleanup_interval: 10000,
        max_inactive_events: 1000,
        end_hint_timeout: 200,
        min_end_histogram_samples: 100,
        end_probability_threshold: 0.9,
        use_unified_heuristics: true,
    },
};

const withDefaults = (value: unknown): OcptParams => {
    const params = (value ?? {}) as Partial<OcptParams>;
    return {
        ...DEFAULT_OCPT_PARAMS,
        ...params,
        heuristics: { ...DEFAULT_OCPT_PARAMS.heuristics, ...(params.heuristics ?? {}) },
    };
};

const Help = ({ label, help, bold }: { label: string; help: string; bold?: boolean }) => (
    <Tooltip>
        <TooltipTrigger asChild>
            <Label
                className={`text-[10px] flex items-center gap-1 cursor-help underline decoration-slate-300 underline-offset-2 ${bold ? 'font-bold text-slate-600' : ''}`}
            >
                {label} <HelpCircle className="w-3 h-3 text-slate-400" />
            </Label>
        </TooltipTrigger>
        <TooltipContent className="max-w-[200px] text-xs">{help}</TooltipContent>
    </Tooltip>
);

interface NumberFieldProps {
    label: string;
    help: string;
    value: number;
    step?: number;
    disabled?: boolean;
    onChange: (value: number) => void;
}

const NumberField = ({ label, help, value, step, disabled, onChange }: NumberFieldProps) => (
    <div className="flex items-center justify-between">
        <Help label={label} help={help} />
        <Input
            type="number"
            step={step}
            disabled={disabled}
            className="nodrag h-6 w-16 text-[10px] px-1 py-0 text-right"
            value={value}
            onChange={(e) => onChange(Number(e.target.value))}
        />
    </div>
);

interface OcptSettingsProps {
    value: unknown;
    onChange: (value: OcptParams) => void;
    disabled?: boolean;
}

/**
 * The settings of the OCPT miner (BPM-W-26) as the event-stream module offered them: memory
 * heuristics off by default; the unified heuristic needs only the two inactivity limits, the
 * classic one also the cleanup interval and the end-activity prediction.
 */
const OcptSettings = ({ value, onChange, disabled }: OcptSettingsProps) => {
    const params = withDefaults(value);
    const h = params.heuristics;
    const [showAdvanced, setShowAdvanced] = useState(false);
    const setHeuristics = (patch: Partial<OcptParams['heuristics']>) =>
        onChange({ ...params, heuristics: { ...h, ...patch } });

    return (
        <TooltipProvider delayDuration={200}>
            <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                    <Help
                        label="Memory heuristics"
                        help="Lose correctness guarantees in order to drastically reduce memory footprint."
                        bold
                    />
                    <Switch
                        className="scale-75"
                        checked={params.use_heuristics}
                        disabled={disabled}
                        onCheckedChange={(use_heuristics) => onChange({ ...params, use_heuristics })}
                    />
                </div>
                {params.use_heuristics && (
                    <button
                        className="flex items-center gap-1 text-slate-500 hover:text-slate-700"
                        onClick={() => setShowAdvanced(!showAdvanced)}
                    >
                        {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                        <span className="text-[10px] font-medium">Advanced settings</span>
                    </button>
                )}
                {params.use_heuristics && showAdvanced && (
                    <div className="flex flex-col gap-2 bg-white p-2 rounded border border-slate-100">
                        <div className="flex items-center justify-between pb-1 border-b border-slate-200/60">
                            <Help
                                label="Unified heuristics"
                                help="Use the mathematically unified cleanup routine with fewer parameters. It checks every event."
                                bold
                            />
                            <Switch
                                className="scale-75"
                                checked={h.use_unified_heuristics}
                                disabled={disabled}
                                onCheckedChange={(use_unified_heuristics) => setHeuristics({ use_unified_heuristics })}
                            />
                        </div>
                        {!h.use_unified_heuristics && (
                            <NumberField
                                label="Cleanup interval"
                                help="How many events to process before triggering a memory cleanup sweep."
                                value={h.cleanup_interval}
                                disabled={disabled}
                                onChange={(cleanup_interval) => setHeuristics({ cleanup_interval })}
                            />
                        )}
                        <NumberField
                            label="Max inactive"
                            help="The strict limit on how many events pass without an object being active before it is aggressively deleted."
                            value={h.max_inactive_events}
                            disabled={disabled}
                            onChange={(max_inactive_events) => setHeuristics({ max_inactive_events })}
                        />
                        <NumberField
                            label="Min inactive"
                            help="The 'soft limit' where the algorithm starts predicting if an object has naturally finished its lifecycle."
                            value={h.end_hint_timeout}
                            disabled={disabled}
                            onChange={(end_hint_timeout) => setHeuristics({ end_hint_timeout })}
                        />
                        {!h.use_unified_heuristics && (
                            <>
                                <NumberField
                                    label="Min end samples"
                                    help="Minimum number of completed lifecycles required to trust prediction data."
                                    value={h.min_end_histogram_samples}
                                    disabled={disabled}
                                    onChange={(min_end_histogram_samples) =>
                                        setHeuristics({ min_end_histogram_samples })
                                    }
                                />
                                <NumberField
                                    label="End threshold"
                                    help="Confidence needed (0.0 to 1.0) to predict an object is permanently done."
                                    value={h.end_probability_threshold}
                                    step={0.01}
                                    disabled={disabled}
                                    onChange={(end_probability_threshold) =>
                                        setHeuristics({ end_probability_threshold })
                                    }
                                />
                            </>
                        )}
                    </div>
                )}
            </div>
        </TooltipProvider>
    );
};

export default OcptSettings;
