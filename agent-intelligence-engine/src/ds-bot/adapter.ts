import { AIE_VERSION } from '../core/version.ts'
import type { DshContext } from '../dsh/context.ts'

export const AIE_PLUGIN_ID = 'agent-intelligence-engine'
export const AIE_TOOL_PREFIX = 'aie_'

export interface DsBotPluginDescriptorSpec {
  id: string
  name: string
  description: string
  version: string
  category: string
  toolPrefixes: string[]
  supportsPerBot: boolean
  locales: Record<string, { name: string; description: string }>
  /** The DSH bundle this row belongs to; DS Bot lists a package once, not once per face. */
  packageName: string
  mount: (host?: { addSystemPrompt?: (text: string) => void }) => { dispose: () => void }
}

/** The part of `ctx.dsBotPlugins` this adapter uses. */
export interface DsBotPluginsService {
  defineBotPlugin?: (spec: DsBotPluginDescriptorSpec) => unknown
  registerPlugin?: (descriptor: unknown) => (() => void) | undefined
  listPlugins?: () => unknown[]
}

/**
 * Register the engine as a DS Bot plugin so its `aie_*` tools can be switched off per Bot
 * and the plugin appears in DS Bot's plugin panel. The tools themselves are registered on
 * the DSH tools service, so they also work without DS Bot; this row exists for Bot-level
 * policy. Returns undefined when DS Bot is not installed.
 */
export function registerDsBotPlugin(ctx: DshContext, options: { version?: string } = {}): (() => void) | undefined {
  const registry = ctx.get('dsBotPlugins') as DsBotPluginsService | undefined
  const register = registry?.registerPlugin
  if (registry === undefined || typeof register !== 'function') return undefined

  const spec: DsBotPluginDescriptorSpec = {
    id: AIE_PLUGIN_ID,
    // The DSH bundle this row speaks for. DS Bot drops a bundle's own row once a registered
    // plugin names its package, so the engine is listed once instead of twice.
    packageName: AIE_PLUGIN_ID,
    name: 'Agent Intelligence Engine',
    description: 'Routes each operation to the right model, verifies execution, and adds browser intelligence for Bots.',
    version: options.version ?? AIE_VERSION,
    category: 'tools',
    toolPrefixes: [AIE_TOOL_PREFIX],
    supportsPerBot: true,
    locales: {
      zh: {
        name: 'Agent Intelligence Engine',
        description: '为每个操作选择合适模型，验证执行结果，并为 Bot 提供浏览器智能。',
      },
    },
    mount: (host?: { addSystemPrompt?: (text: string) => void }) => {
      host?.addSystemPrompt?.(
        'When the user asks whether the Agent Intelligence Engine is working, what it is doing, or how much it cost, call aie_dashboard and render its show_view payload with show_view. '
        + 'To change its settings, call aie_settings_view and render its show_view payload with show_view (await_reply true). '
        + 'When the user submits, apply the returned values with aie_config using its mapping, and pass persist: true so the choice survives a restart. '
        + 'Route values "" mean Auto.',
      )
      return { dispose: () => {} }
    },
  }
  const define = registry.defineBotPlugin
  const descriptor = typeof define === 'function' ? define(spec) : spec
  const dispose = register(descriptor)
  return typeof dispose === 'function' ? dispose : () => {}
}
