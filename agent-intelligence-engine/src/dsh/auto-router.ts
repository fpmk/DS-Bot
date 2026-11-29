import type { AgentIntelligence } from '../core/service.ts'
import type { RouteDecision, RouteTarget, Usage } from '../core/types.ts'
import type { DshContext } from './context.ts'
import type { Logger } from '../core/logger.ts'
import { describeError } from '../core/errors.ts'

interface AgentLike {
  id?: string
  session?: { id?: string; header?: { id?: string } }
  model?: { select(selection: { provider: string; model: string; reasoningEffort?: string }): unknown }
}

interface MessageLike {
  content?: Array<{ type?: string; text?: string }>
}

interface InboxPayload {
  agent?: AgentLike
  message?: MessageLike
  turn?: number
}

interface SessionState {
  decision?: RouteDecision
  actual?: RouteTarget
  usage?: Usage
  failures: number
}

export interface AutoRouterOptions {
  ctx: DshContext
  engine: AgentIntelligence
  logger: Logger
  /** When present, a session that cannot see `aie_status` (the row is off for that Bot)
   * is left alone, so the per-Bot switch also switches routing off. */
  tools?: { get?: (name: string, scope?: string) => unknown }
  /** Runs before each claimed turn, so live settings edits are applied first. */
  beforeTurn?: () => void
}

const CLASSIFY_CHARS = 2_000

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
}

function textOf(message: MessageLike | undefined): string {
  const blocks = message?.content
  if (!Array.isArray(blocks)) return ''
  const text = blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join(' ')
  return text.slice(0, CLASSIFY_CHARS)
}

function sessionIdOf(agent: AgentLike | undefined): string | undefined {
  const id = agent?.session?.header?.id ?? agent?.session?.id ?? agent?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

function routeOf(value: unknown): RouteTarget | undefined {
  const route = record(value)
  if (typeof route?.provider !== 'string' || typeof route.model !== 'string') return undefined
  const target: RouteTarget = { provider: route.provider, model: route.model }
  if (typeof route.reasoningEffort === 'string') target.reasoningEffort = route.reasoningEffort
  return target
}

function usageOf(value: unknown): Usage | undefined {
  const usage = record(value)
  if (usage === undefined) return undefined
  const number = (key: string): number | undefined => (typeof usage[key] === 'number' ? (usage[key] as number) : undefined)
  const result: Usage = {
    ...(number('inputTokens') === undefined ? {} : { inputTokens: number('inputTokens') }),
    ...(number('cachedInputTokens') === undefined ? {} : { cachedInputTokens: number('cachedInputTokens') }),
    ...(number('outputTokens') === undefined ? {} : { outputTokens: number('outputTokens') }),
  }
  return Object.keys(result).length === 0 ? undefined : result
}

/**
 * Applies routing to live sessions: on every claimed input it picks a route for the
 * coming turn, on outcome it records what actually ran. Passive mode makes it a no-op,
 * so installing the engine never changes a turn unless the operator opted in.
 */
export function installAutoRouter({ ctx, engine, logger, tools, beforeTurn }: AutoRouterOptions): () => void {
  const states = new Map<string, SessionState>()
  const enabled = (): boolean => engine.mode !== 'passive' && engine.config.routing.autoRoute

  const sessionEnabled = (sessionId: string): boolean => {
    if (tools?.get === undefined) return true
    try {
      return tools.get('aie_status', sessionId) !== undefined
    } catch {
      // A failed visibility check must not silently reroute a Bot that switched the row off.
      return false
    }
  }

  const stateOf = (id: string): SessionState => {
    const known = states.get(id)
    if (known !== undefined) return known
    const fresh: SessionState = { failures: 0 }
    states.set(id, fresh)
    return fresh
  }

  const select = (agent: AgentLike | undefined, route: RouteTarget, sessionId: string): void => {
    try {
      const result = agent?.model?.select?.({
        provider: route.provider,
        model: route.model,
        ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
      })
      void Promise.resolve(result).catch(error => logger.warn('aie: selecting a route failed for %s: %s', sessionId, describeError(error)))
    } catch (error) {
      logger.warn('aie: selecting a route failed for %s: %s', sessionId, describeError(error))
    }
  }

  const onClaimed = (payload: unknown): void => {
    try {
      beforeTurn?.()
    } catch (error) {
      logger.warn('aie: applying live settings failed: %s', describeError(error))
    }
    if (!enabled()) return
    try {
      const input = payload as InboxPayload
      const agent = input.agent
      const sessionId = sessionIdOf(agent)
      if (sessionId === undefined) return
      if (!sessionEnabled(sessionId)) return
      const state = stateOf(sessionId)
      const text = textOf(input.message)
      // A failed turn escalates the next one to the strongest class before the step is prepared.
      const decision = engine.route({
        text,
        ...(state.failures > 0 ? { routeClass: 'reasoning' as const } : {}),
        agentId: sessionId,
        taskId: sessionId,
      })
      if (decision.route === null) {
        logger.debug('aie: no route for %s: %s', sessionId, decision.reason)
        return
      }
      select(agent, decision.route, sessionId)
      state.decision = decision
      logger.debug('aie: %s routed to %s/%s (%s)', sessionId, decision.route.provider, decision.route.model, decision.routeClass)
    } catch (error) {
      logger.warn('aie: routing a claimed input failed: %s', describeError(error))
    }
  }

  const onSessionEvent = (session: unknown, event: unknown): void => {
    try {
      const sessionId = sessionIdOf(record(session) as AgentLike | undefined)
      if (sessionId === undefined) return
      const type = record(event)?.type
      const data = record(record(event)?.data)
      if (type === 'request/header') {
        const header = record(data?.header)
        const route = routeOf(record(header?.config))
        if (route !== undefined) stateOf(sessionId).actual = route
        return
      }
      if (type === 'assistant/message') {
        const usage = usageOf(data?.usage)
        if (usage !== undefined) stateOf(sessionId).usage = usage
        return
      }
      if (type !== 'turn/end') return
      if (!enabled()) return
      const state = stateOf(sessionId)
      const route = state.actual ?? state.decision?.route ?? undefined
      if (route === undefined) return
      const reason = record(data?.reason)
      const kind = typeof reason?.kind === 'string' ? reason.kind : 'unknown'
      const failed = kind === 'error' || kind === 'aborted'
      const failureCode = kind === 'error'
        ? (typeof record(reason?.reason)?.kind === 'string' ? String(record(reason?.reason)?.kind) : 'TURN_ERROR')
        : kind === 'aborted' ? 'ABORTED' : undefined
      engine.recordAttempt({
        route,
        routeClass: state.decision?.routeClass ?? 'default',
        category: state.decision?.category ?? 'unknown',
        ok: !failed,
        agentId: sessionId,
        taskId: sessionId,
        ...(state.usage === undefined ? {} : { usage: state.usage }),
        ...(failureCode === undefined ? {} : { failureCode }),
      })
      // Aborted turns are the user's choice, not a model failure; they do not escalate.
      state.failures = failed && kind === 'error' ? state.failures + 1 : 0
      state.decision = undefined
      state.actual = undefined
      state.usage = undefined
    } catch (error) {
      logger.warn('aie: recording a turn outcome failed: %s', describeError(error))
    }
  }

  const disposers: Array<(() => void) | void> = []
  try {
    disposers.push(ctx.on?.('agent/inbox/claimed', onClaimed) as (() => void) | void)
    disposers.push(ctx.on?.('session/event', onSessionEvent) as (() => void) | void)
  } catch (error) {
    logger.warn('aie: installing the auto router failed: %s', describeError(error))
  }
  return () => {
    for (const dispose of disposers) {
      if (typeof dispose === 'function') {
        try {
          dispose()
        } catch {
          // A half-removed listener must not keep the other one registered.
        }
      }
    }
    states.clear()
  }
}
