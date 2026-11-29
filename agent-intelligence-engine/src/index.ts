// DSH plugin entry (name/inject/apply) plus the engine's public programmatic API.
export { apply, inject, name } from './dsh/plugin.ts'
export { createTools } from './dsh/tools.ts'
export { AIE_PLUGIN_ID, AIE_TOOL_PREFIX, registerDsBotPlugin } from './ds-bot/adapter.ts'
export type { DsBotPluginDescriptorSpec, DsBotPluginsService } from './ds-bot/adapter.ts'
export * from './core/index.ts'
