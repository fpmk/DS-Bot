// The auto router is the piece that changes behaviour, so these tests drive the exact
// host events it listens to: a claimed input, the request header, the usage chunk and
// the turn outcome.
import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentIntelligence, SILENT_LOGGER, resolveConfig } from '../lib/core/index.js'
import { installAutoRouter } from '../lib/dsh/auto-router.js'

const MODELS = [
  { provider: 'fast-co', id: 'fast-1', inputModalities: ['text'] },
  { provider: 'reason-co', id: 'reason-1', inputModalities: ['text'], reasoningEfforts: ['low', 'high'] },
]
const llm = {
  listProviders: () => ['fast-co', 'reason-co'],
  listModels: (provider: string) => MODELS.filter(model => model.provider === provider),
}

function harness(options: {
  mode?: 'passive' | 'assisted'
  autoRoute?: boolean
  models?: Record<string, string>
  tools?: { get?: (name: string, scope?: string) => unknown }
} = {}) {
  const handlers = new Map<string, Array<(...args: unknown[]) => void>>()
  const ctx = {
    on: (name: string, handler: (...args: unknown[]) => void) => {
      const list = handlers.get(name) ?? []
      list.push(handler)
      handlers.set(name, list)
      return () => { handlers.set(name, (handlers.get(name) ?? []).filter(entry => entry !== handler)) }
    },
  }
  const engine = new AgentIntelligence({
    config: resolveConfig({
      mode: options.mode ?? 'assisted',
      models: options.models ?? { fast: 'fast-co/fast-1', reasoning: 'reason-co/reason-1' },
      routing: options.autoRoute === undefined ? {} : { autoRoute: options.autoRoute },
      pricing: [{ provider: 'fast-co', model: 'fast-1', inputPerMillion: 1, outputPerMillion: 1 }],
    }),
    llm,
  })
  const dispose = installAutoRouter({ ctx: ctx as never, engine, logger: SILENT_LOGGER, ...(options.tools === undefined ? {} : { tools: options.tools }) })
  const fire = (name: string, ...args: unknown[]) => {
    for (const handler of handlers.get(name) ?? []) handler(...args)
  }
  const selections: Array<Record<string, unknown>> = []
  const agent = { session: { id: 'session-1' }, model: { select: (selection: Record<string, unknown>) => { selections.push(selection) } } }
  const claimed = (text: string) => fire('agent/inbox/claimed', { agent, message: { content: [{ type: 'text', text }] }, turn: 1 })
  const event = (type: string, data: Record<string, unknown>) => fire('session/event', { id: 'session-1' }, { type, data })
  return { engine, dispose, fire, selections, agent, claimed, event }
}

test('a claimed input selects a route before the step is prepared', () => {
  const h = harness()
  h.claimed('hello there')
  assert.deepEqual(h.selections[0], { provider: 'fast-co', model: 'fast-1' })
  const summary = h.engine.summary()
  assert.equal(summary.metrics.decisions, 1)
  assert.equal(summary.metrics.attempts, 0)
})

test('a turn outcome records the route that actually ran, its usage and cost', () => {
  const h = harness()
  h.claimed('hello')
  h.event('request/header', { header: { config: { provider: 'fast-co', model: 'fast-1' } } })
  h.event('assistant/message', { usage: { inputTokens: 1_000, outputTokens: 1_000 } })
  h.event('turn/end', { reason: { kind: 'completed' } })
  const summary = h.engine.summary()
  assert.equal(summary.metrics.attempts, 1)
  assert.equal(summary.metrics.successes, 1)
  assert.equal(summary.metrics.costUsd, 0.002)
})

test('a failed turn escalates the next claimed input to reasoning', () => {
  const h = harness()
  h.claimed('hello')
  h.event('request/header', { header: { config: { provider: 'fast-co', model: 'fast-1' } } })
  h.event('turn/end', { reason: { kind: 'error', reason: { kind: 'RATE_LIMIT' } } })
  assert.equal(h.engine.summary().metrics.attempts, 1)
  assert.equal(h.engine.summary().metrics.successes, 0)
  h.claimed('hello again')
  assert.deepEqual(h.selections[1], { provider: 'reason-co', model: 'reason-1' })
})

test('an aborted turn does not escalate the next one', () => {
  const h = harness()
  h.claimed('hello')
  h.event('request/header', { header: { config: { provider: 'fast-co', model: 'fast-1' } } })
  h.event('turn/end', { reason: { kind: 'aborted' } })
  h.claimed('hello again')
  assert.deepEqual(h.selections[1], { provider: 'fast-co', model: 'fast-1' })
})

test('passive mode never touches a turn and never records attempts', () => {
  const h = harness({ mode: 'passive' })
  h.claimed('hello')
  h.event('turn/end', { reason: { kind: 'completed' } })
  assert.equal(h.selections.length, 0)
  assert.equal(h.engine.summary().metrics.decisions, 0)
  assert.equal(h.engine.summary().metrics.attempts, 0)
})

test('autoRoute=false leaves behaviour unchanged', () => {
  const h = harness({ autoRoute: false })
  h.claimed('hello')
  assert.equal(h.selections.length, 0)
})

test('disposing removes both listeners', () => {
  const h = harness()
  h.dispose()
  h.claimed('hello')
  assert.equal(h.selections.length, 0)
})

test('a session that cannot see the tools is not routed', () => {
  const h = harness({ tools: { get: () => undefined } })
  h.claimed('hello')
  assert.equal(h.selections.length, 0)
})

test('a visible tool surface enables routing for that session', () => {
  const seen: Array<string | undefined> = []
  const h = harness({ tools: { get: (name, scope) => { seen.push(scope); return name === 'aie_status' ? { name } : undefined } } })
  h.claimed('hello')
  assert.deepEqual(seen, ['session-1'])
  assert.equal(h.selections.length, 1)
})

test('derived routes come from the host catalog when the config names none', async () => {
  const engine = new AgentIntelligence({ config: { mode: 'assisted' }, llm })
  await new Promise(resolve => setTimeout(resolve, 10))
  const derived = engine.status().derived
  assert.deepEqual(derived.fast, { provider: 'fast-co', model: 'fast-1' })
  assert.deepEqual(derived.reasoning, { provider: 'reason-co', model: 'reason-1' })
  const decision = engine.route({ text: 'hello' })
  assert.equal(decision.route?.provider, 'fast-co')
})
