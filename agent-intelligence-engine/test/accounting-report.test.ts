import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentIntelligence, accountingOf } from '../lib/core/service.js'
import { createTools } from '../lib/dsh/tools.js'
import { buildDashboardView } from '../lib/settings/dashboard.js'
import { runUiTest, withModelAccounting } from '../lib/testing/index.js'

const MODELS = [
  { provider: 'fast-co', id: 'fast-1', inputModalities: ['text'] },
  { provider: 'reason-co', id: 'reason-1', inputModalities: ['text'], reasoningEfforts: ['low', 'high'] },
]

/** A provider list in DSH's own shape: `{ id, name }`, where only `id` is a route key. */
const llm = {
  listProviders: () => [{ id: 'fast-co', name: 'Fast Co' }, { id: 'reason-co', name: 'Reason Co' }],
  listModels: (provider: string) => MODELS.filter(model => model.provider === provider),
}

function engine(withLlm = true, extra: Record<string, unknown> = {}) {
  return new AgentIntelligence({
    config: {
      mode: 'assisted',
      models: { fast: 'fast-co/fast-1', reasoning: 'reason-co/reason-1', decision: 'reason-co/reason-1' },
      ...extra,
    },
    ...(withLlm ? { llm } : {}),
  })
}

const HOST = {
  complete: async () => ({ text: 'not a plan, fall back to the deterministic one' }),
}

async function toolPayload(instance: AgentIntelligence, name: string, args: Record<string, unknown>) {
  instance.useHost(HOST)
  const definition = createTools(instance).find(tool => tool.name === name)
  assert.ok(definition, `${name} is registered`)
  return JSON.parse(String(await definition.execute(args, {}))) as Record<string, unknown>
}

test('modelsKnown counts models when the host lists providers as { id, name }', async () => {
  const broken = engine()
  await broken.capabilities.whenSettled()
  assert.equal(broken.status().health.modelsKnown, 2, 'both providers were queried by route id')
  assert.deepEqual(
    broken.status().routesConfigured.map(route => `${route.provider}/${route.model}`).sort(),
    ['fast-co/fast-1', 'reason-co/reason-1'],
  )
})

test('with no model service the counts stay honest: zero discovered, routes still named', async () => {
  const alone = engine(false)
  const status = alone.status()
  assert.equal(status.health.modelsKnown, 0)
  assert.equal(status.routesConfigured.length, 2)
  assert.equal(status.health.capabilities.pricingCards, 0, 'no price cards configured, so no priced routes')
  const view = buildDashboardView({
    mode: status.mode,
    health: status.health,
    models: status.models,
    derived: status.derived,
    routesConfigured: status.routesConfigured,
    breakers: status.breakers,
    metrics: status.metrics,
    recent: [],
  })
  const text = JSON.stringify(view)
  assert.match(text, /2 routes are configured explicitly/, 'the empty catalog callout names the configured routes')
  assert.match(text, /0 models discovered · 2 routes configured/)
  assert.match(text, /no price cards configured — DSH publishes no prices/)
})

test('price cards are configuration, and they are counted when present', () => {
  const priced = engine(false, {
    pricing: [{ provider: 'fast-co', model: 'fast-1', inputPerMillion: 1, outputPerMillion: 2 }],
  })
  assert.equal(priced.status().health.capabilities.pricingCards, 1)
})

test('an execution report carries wall time, model calls and the route of each call', async () => {
  const instance = engine()
  instance.useHost({
    complete: async ({ route }) => {
      if (route.model === 'reason-1') return { text: 'still not a plan' }
      return { text: 'done', usage: { inputTokens: 10, outputTokens: 5 } }
    },
  })
  const payload = await toolPayload(instance, 'aie_execute', { objective: 'rename the file', taskId: 'qa-run-1' })
  const accounting = payload.accounting as {
    taskId: string
    wallMs: number
    modelCalls: number
    routes: Array<{ step: string; route: { provider: string; model: string }; durationMs: number }>
  }
  assert.equal(accounting.taskId, 'qa-run-1')
  assert.equal(typeof accounting.wallMs, 'number')
  assert.ok(accounting.wallMs >= 0)
  assert.equal(accounting.modelCalls, payload.llmCalls)
  assert.ok(accounting.routes.length >= 1)
  assert.equal(accounting.routes[0]?.route.provider, 'fast-co', 'internal execution steps run on fast')
  assert.equal(accounting.routes[0]?.route.model, 'fast-1')
  assert.equal(typeof accounting.routes[0]?.durationMs, 'number')
  assert.doesNotMatch(JSON.stringify(payload), /sk-|api[_-]?key|token/i, 'no secret shape leaks into a report')
})

test('the same accounting is available from the metrics ledger for a task id', async () => {
  const instance = engine()
  instance.useHost({ complete: async () => ({ text: 'done', usage: { inputTokens: 1, outputTokens: 1 } }) })
  await instance.execute({ objective: 'rename the file', taskId: 'qa-run-2' })
  const payload = await toolPayload(instance, 'aie_metrics', { taskId: 'qa-run-2' })
  const accounting = payload.accounting as { taskId: string; modelCalls: number; routes: unknown[] }
  assert.equal(accounting.taskId, 'qa-run-2')
  assert.equal(accounting.modelCalls, 1)
  assert.equal(accounting.routes.length, 1)
  assert.equal((payload.budget as { attempts: number }).attempts, 1)
})

test('a UI test report can carry the model calls it caused', async () => {
  const report = await runUiTest({
    objective: 'reach the app',
    driver: { goto: async () => {} } as never,
    checks: [],
    evidence: false,
  })
  assert.equal(report.accounting, undefined, 'the runner makes no model call of its own')
  const withCalls = withModelAccounting(report, [
    { step: 'ui-test-plan', route: { provider: 'fast-co', model: 'fast-1' }, routeClass: 'fast', durationMs: 40 },
  ])
  assert.deepEqual(withCalls.accounting, {
    taskId: 'reach the app',
    wallMs: report.durationMs,
    modelCalls: 1,
    routes: [{ step: 'ui-test-plan', route: { provider: 'fast-co', model: 'fast-1' }, routeClass: 'fast', durationMs: 40 }],
  })
})

test('accountingOf is pure: the same report always gives the same numbers', async () => {
  const instance = engine()
  instance.useHost({ complete: async () => ({ text: 'done' }) })
  const report = await instance.execute({ objective: 'rename the file', taskId: 'qa-run-3' })
  const first = accountingOf(report)
  assert.deepEqual(accountingOf(report), first)
  assert.equal(first.modelCalls, report.llmCalls)
  assert.equal(first.routes.length, report.steps.filter(step => step.route !== undefined).length)
})
