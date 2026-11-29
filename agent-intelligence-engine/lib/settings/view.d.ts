import type { AieConfig } from '../core/config.ts';
import type { ModelInfo } from '../core/router/capabilities.ts';
export interface SettingsChoices {
    /** Known provider/model routes to offer as choices for a class. */
    models: ModelInfo[];
}
/**
 * The settings card a Bot renders with `show_view`. Everything is a declarative
 * component from DS Bot's fixed catalogue — no HTML, no scripts — and the submitted
 * inputs come back to the Bot, which applies them with `aie_config`.
 */
export declare function buildSettingsView(config: AieConfig, choices: SettingsChoices): Record<string, unknown>;
/** How the Bot turns the submitted inputs into an `aie_config` call. */
export declare const SETTINGS_MAPPING: Record<string, string>;
export declare function settingsViewPayload(config: AieConfig, choices: SettingsChoices): Record<string, unknown>;
