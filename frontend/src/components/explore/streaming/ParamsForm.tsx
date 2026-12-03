import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { Switch } from '~/components/ui/switch';

const humanize = (key: string) => key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

interface ParamsFormProps {
    /** The current parameters. */
    value: unknown;
    onChange: (value: unknown) => void;
    disabled?: boolean;
}

/**
 * Edits algorithm or heuristic parameters generically from their JSON shape (the catalog's
 * defaults): booleans as switches, numbers and strings as inputs, objects as nested groups.
 */
const ParamsForm = ({ value, onChange, disabled }: ParamsFormProps) => {
    if (!isObject(value) || Object.keys(value).length === 0) {
        return <p className="text-[10px] text-slate-400 italic">No parameters</p>;
    }
    return (
        <div className="flex flex-col gap-1.5">
            {Object.entries(value).map(([key, field]) => {
                const set = (next: unknown) => onChange({ ...value, [key]: next });
                if (isObject(field)) {
                    return (
                        <div key={key} className="flex flex-col gap-1">
                            <p className="text-[10px] font-semibold text-slate-600">{humanize(key)}</p>
                            <div className="pl-2 border-l border-slate-200">
                                <ParamsForm value={field} onChange={set} disabled={disabled} />
                            </div>
                        </div>
                    );
                }
                return (
                    <div key={key} className="flex items-center justify-between gap-2">
                        <Label className="text-[10px] text-slate-600">{humanize(key)}</Label>
                        {typeof field === 'boolean' ? (
                            <Switch
                                className="scale-75"
                                checked={field}
                                disabled={disabled}
                                onCheckedChange={(checked) => set(checked)}
                            />
                        ) : typeof field === 'number' ? (
                            <Input
                                type="number"
                                className="nodrag h-6 w-20 text-[10px] px-1 py-0 text-right"
                                value={field}
                                step={Number.isInteger(field) ? 1 : 0.01}
                                disabled={disabled}
                                onChange={(e) => set(e.target.value === '' ? 0 : Number(e.target.value))}
                            />
                        ) : (
                            <Input
                                className="nodrag h-6 w-24 text-[10px] px-1 py-0"
                                value={field == null ? '' : String(field)}
                                placeholder="default"
                                disabled={disabled}
                                onChange={(e) => set(e.target.value)}
                            />
                        )}
                    </div>
                );
            })}
        </div>
    );
};

export default ParamsForm;
