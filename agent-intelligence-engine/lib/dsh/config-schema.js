export const ROW_ID = 'agent-intelligence-engine';
export const GUI_FIELDS = ['mode', 'autoRoute', 'fast', 'economy', 'reasoning', 'vision', 'maxCostUsdPerTask', 'maxLlmCallsPerTask', 'pricingJson'];
let Config;
try {
    const z = (await import('@deepseek-ai/schemastery')).default;
    Config = z.object({
        mode: z.union([z.const('passive'), z.const('assisted'), z.const('managed')]).default('passive').volatile(),
        autoRoute: z.boolean().default(true).volatile(),
        fast: z.string().default('').volatile(),
        economy: z.string().default('').volatile(),
        reasoning: z.string().default('').volatile(),
        vision: z.string().default('').volatile(),
        maxCostUsdPerTask: z.number().default(0).volatile(),
        maxLlmCallsPerTask: z.number().default(0).volatile(),
        pricingJson: z.string().default('').volatile(),
    });
}
catch {
    // No settings schema on this host; the engine works from its own config file instead.
}
export { Config };
/**
 * Volatile config fields arrive as stable live references (`{ get() }`), not plain
 * values, so the settings page can change them without reloading the plugin. Read one
 * snapshot of the row's values here.
 */
export function readRowConfig(raw) {
    const row = record(raw) ?? {};
    const values = {};
    for (const [key, value] of Object.entries(row)) {
        const live = value;
        values[key] = live !== null && typeof live === 'object' && typeof live.get === 'function' ? live.get() : value;
    }
    return values;
}
function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}
function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}
function nonNegative(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}
/**
 * Map the row's flat, form-friendly config to the engine's nested shape. A row that
 * already carries the nested shape (an older hand-written config or a test) passes
 * through unchanged.
 */
export function engineConfigFromRow(raw) {
    const row = record(raw) ?? {};
    if (row.models !== undefined || row.routing !== undefined || row.limits !== undefined || row.pricing !== undefined) {
        return row;
    }
    const models = {};
    for (const routeClass of ['fast', 'economy', 'reasoning', 'vision']) {
        const value = text(row[routeClass]);
        if (value !== '')
            models[routeClass] = value;
    }
    const limits = {};
    const cost = nonNegative(row.maxCostUsdPerTask);
    const calls = nonNegative(row.maxLlmCallsPerTask);
    if (cost !== undefined)
        limits.maxCostUsdPerTask = cost;
    if (calls !== undefined)
        limits.maxLlmCallsPerTask = Math.round(calls);
    const pricingText = text(row.pricingJson);
    let pricing = [];
    if (pricingText !== '') {
        try {
            const parsed = JSON.parse(pricingText);
            if (!Array.isArray(parsed))
                throw new Error('pricing must be a JSON array');
            pricing = parsed;
        }
        catch (error) {
            throw new Error(`pricingJson is not valid price cards: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    const mode = text(row.mode);
    return {
        ...(mode === '' ? {} : { mode }),
        models,
        routing: { autoRoute: row.autoRoute !== false },
        ...(Object.keys(limits).length === 0 ? {} : { limits }),
        pricing,
    };
}
