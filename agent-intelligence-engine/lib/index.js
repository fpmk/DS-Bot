// DSH plugin entry (name/inject/apply) plus the engine's public programmatic API.
export { apply, inject, name } from "./dsh/plugin.js";
export { Config, engineConfigFromRow, GUI_FIELDS, readRowConfig, ROW_ID } from "./dsh/config-schema.js";
export { createTools } from "./dsh/tools.js";
export { AIE_PLUGIN_ID, AIE_TOOL_PREFIX, registerDsBotPlugin } from "./ds-bot/adapter.js";
export { BROWSER_PROVIDER_ID, BROWSER_TOOL_PREFIX, browserProviderSpec, conditionFrom, registerBrowserProvider } from "./ds-bot/browser.js";
export * from "./core/index.js";
