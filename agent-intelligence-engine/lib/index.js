// DSH plugin entry (name/inject/apply) plus the engine's public programmatic API.
export { apply, inject, name } from "./dsh/plugin.js";
export { createTools } from "./dsh/tools.js";
export { AIE_PLUGIN_ID, AIE_TOOL_PREFIX, registerDsBotPlugin } from "./ds-bot/adapter.js";
export * from "./core/index.js";
