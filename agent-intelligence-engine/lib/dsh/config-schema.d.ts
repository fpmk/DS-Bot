interface SchemaLike {
    volatile(): SchemaLike;
    default(value: unknown): SchemaLike;
    description(text: string): SchemaLike;
}
interface SchemaObjectLike extends SchemaLike {
    dict: Record<string, SchemaLike>;
}
export declare const ROW_ID = "agent-intelligence-engine";
export declare const GUI_FIELDS: readonly ["mode", "autoRoute", "fast", "economy", "reasoning", "vision", "decision", "maxCostUsdPerTask", "maxLlmCallsPerTask", "pricingJson"];
export declare const ROUTE_FIELDS: readonly ["fast", "economy", "reasoning", "vision", "decision"];
export type RouteField = (typeof ROUTE_FIELDS)[number];
/** One model the host serves, as the settings form offers it. */
export interface GuiModelChoice {
    provider: string;
    model: string;
    /** Whether the model takes image input; the vision route needs one that does. */
    images?: boolean;
}
/** The choices the route selects offer. */
export interface GuiChoices {
    models: GuiModelChoice[];
    /** Configured route aliases, which stay selectable. */
    aliases?: string[];
    /** The routes in the running configuration; kept selectable when the catalog lost them. */
    current?: Partial<Record<RouteField, string>>;
}
export declare const Config: SchemaObjectLike | undefined;
/**
 * Turn the four route fields into selects over the models this host actually serves.
 *
 * DSH reads the schema once per settings read, so replacing the field schemas in place is
 * what reaches the form; the initial schema keeps plain strings, which also means a config
 * saved in any earlier session still validates when the plugin mounts.
 */
export declare function updateGuiChoices(choices: GuiChoices): boolean;
/**
 * Volatile config fields arrive as stable live references (`{ get() }`), not plain
 * values, so the settings page can change them without reloading the plugin. Read one
 * snapshot of the row's values here.
 */
export declare function readRowConfig(raw: unknown): Record<string, unknown>;
/**
 * Map the row's flat, form-friendly config to the engine's nested shape.
 *
 * The settings schema always fills in every flat field, so a row can carry both shapes at
 * once: the form fields and an engine-shaped config someone wrote by hand. Merge them, with
 * the nested values winning — a hand-written `models`/`routing`/`limits` entry states an
 * intent that form defaults must not overwrite.
 */
export declare function engineConfigFromRow(raw: unknown): Record<string, unknown>;
export {};
