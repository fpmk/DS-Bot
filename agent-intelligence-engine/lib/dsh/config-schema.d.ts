interface SchemaLike {
    volatile(): SchemaLike;
    default(value: unknown): SchemaLike;
}
export declare const ROW_ID = "agent-intelligence-engine";
export declare const GUI_FIELDS: readonly ["mode", "autoRoute", "fast", "economy", "reasoning", "vision", "maxCostUsdPerTask", "maxLlmCallsPerTask", "pricingJson"];
declare let Config: SchemaLike | undefined;
export { Config };
/**
 * Volatile config fields arrive as stable live references (`{ get() }`), not plain
 * values, so the settings page can change them without reloading the plugin. Read one
 * snapshot of the row's values here.
 */
export declare function readRowConfig(raw: unknown): Record<string, unknown>;
/**
 * Map the row's flat, form-friendly config to the engine's nested shape. A row that
 * already carries the nested shape (an older hand-written config or a test) passes
 * through unchanged.
 */
export declare function engineConfigFromRow(raw: unknown): Record<string, unknown>;
