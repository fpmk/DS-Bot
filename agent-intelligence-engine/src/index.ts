// DSH plugin entry (name/inject/apply) plus the engine's public programmatic API.
export { apply, inject, name } from './dsh/plugin.ts'
export { Config, engineConfigFromRow, GUI_FIELDS, readRowConfig, ROW_ID } from './dsh/config-schema.ts'
export { createTools } from './dsh/tools.ts'
export { AIE_PLUGIN_ID, AIE_TOOL_PREFIX, registerDsBotPlugin } from './ds-bot/adapter.ts'
export { BROWSER_PROVIDER_ID, BROWSER_TOOL_PREFIX, browserProviderSpec, conditionFrom, registerBrowserProvider } from './ds-bot/browser.ts'
export type { DsBotPluginDescriptorSpec, DsBotPluginsService } from './ds-bot/adapter.ts'
export * from './core/index.ts'
