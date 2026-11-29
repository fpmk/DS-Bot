import { resolveConfig } from '../core/config.ts'
import { AieError, describeError } from '../core/errors.ts'
import { Logger } from '../core/logger.ts'
import type { LogSink } from '../core/logger.ts'
import { AgentIntelligence } from '../core/service.ts'
import { registerDsBotPlugin } from '../ds-bot/adapter.ts'
import type { DshContext, ToolsService } from './context.ts'
import { createTools } from './tools.ts'

export const name = 'agent-intelligence-engine'
export const inject = ['tools']

const SERVICE_NAME = 'agentIntelligence'

function logSink(ctx: DshContext): LogSink {
  const logger = ctx.logger
  if (logger === undefined) return console
  return {
    error: (...args) => logger.error?.(...args),
    warn: (...args) => logger.warn?.(...args),
    info: (...args) => logger.info?.(...args),
    debug: (...args) => logger.debug?.(...args),
  }
}

/**
 * DSH plugin entry. A bad configuration fails activation with a readable message; every
 * runtime failure inside the engine is caught and reported, never allowed to break a turn.
 */
export function apply(ctx: DshContext, rawConfig: unknown = {}): void {
  const config = resolveConfig(rawConfig)
  const logger = new Logger(config.logLevel, logSink(ctx))
  const engine = new AgentIntelligence({ config, logger })
  ctx.provide?.(SERVICE_NAME, engine)

  const tools = ctx.get('tools') as ToolsService | undefined
  if (tools === undefined) throw new AieError('NO_TOOLS', 'the tools service is required and was not available')

  ctx.effect(() => {
    const definitions = createTools(engine)
    const disposers = definitions.map(tool => tools.register(tool))
    logger.info('aie: mounted (mode=%s, tools=%d)', config.mode, definitions.length)
    return () => {
      for (const dispose of disposers.reverse()) {
        if (typeof dispose === 'function') {
          try {
            dispose()
          } catch {
            // A half-removed tool must not keep the rest registered.
          }
        }
      }
    }
  }, 'aie:tools')

  ctx.inject(['llm'], child => {
    engine.useLlm(child.get('llm') as Parameters<AgentIntelligence['useLlm']>[0])
    child.effect(() => () => engine.useLlm(undefined), 'aie:llm')
  })

  ctx.inject(['agents'], child => {
    engine.useAgents(child.get('agents') as Parameters<AgentIntelligence['useAgents']>[0])
    child.effect(() => () => engine.useAgents(undefined), 'aie:agents')
  })

  // DS Bot may mount before or after this row; inject waits for the service either way.
  ctx.inject(['dsBotPlugins'], child => {
    const dispose = registerDsBotPlugin(child)
    engine.noteDsBot(dispose !== undefined)
    logger.info(dispose === undefined ? 'aie: DS Bot not present; global tools only' : 'aie: registered as a DS Bot plugin')
    child.effect(() => () => {
      dispose?.()
      engine.noteDsBot(false)
    }, 'aie:ds-bot')
  })

  ctx.effect(() => () => {
    try {
      engine.dispose()
    } catch (error) {
      ctx.logger?.warn?.('aie: dispose failed:', describeError(error))
    }
  }, 'aie:lifecycle')
}
