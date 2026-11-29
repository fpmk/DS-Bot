import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AgentIntelligence,
  CapabilityIndex,
  classify,
  estimateCost,
  MetricsStore,
  ModelRouter,
  RateTable,
  resolveConfig,
} from '../lib/core/index.js'

const MODELS = [
  { provider: 'fast-co', id: 'fast-1', inputModalities: ['text'] },
  { provider: 'reason-co', id: 'reason-1', inputModalities: ['text'] },
  { provider: 'vision-co', id: 'vision-1', inputModalities: ['text', 'image'] },
]
// The real DSH service lists providers synchronously and models per provider.
const llm = {
  listProviders: () => ['fast-co', 'reason-co', 'vision-co'],
  listModels: (provider: string) => MODELS.filter(model => model.provider === provider),
}

function makeConfig(overrides: Record<string, unknown> = {}) {
  return resolveConfig({
    mode: 'assisted',
    models: {
      fast: 'fast-co/fast-1',
      economy: 'fast-co/fast-1',
      reasoning: 'reason-co/reason-1',
      vision: 'vision-co/vision-1',
    },
    routing: { breakerFailureThreshold: 2, breakerCooldownMs: 1_000 },
    ...overrides,
  })
}

function makeRouter(overrides: Record<string, unknown> = {}, now?: () => number) {
  const config = makeConfig(overrides)
  const capabilities = new CapabilityIndex(llm)
  capabilities.refresh()
  const metrics = new MetricsStore()
  const rates = new RateTable(config.pricing)
  return {
    config,
    router: new ModelRouter({ config, capabilities, metrics, rates, ...(now === undefined ? {} : { now }) }),
    metrics,
    capabilities,
    rates,
  }
}

test('the classifier separates cheap work from reasoning work', () => {
  assert.equal(classify({ text: 'hello' }).category, 'chat')
  assert.equal(classify({ text: 'click the save button on the page' }).category, 'browser')
  assert.equal(classify({ text: 'debug why login fails' }).category, 'debugging')
  assert.equal(classify({ text: 'plan the migration in three steps' }).category, 'planning')
  assert.equal(classify({ text: 'take a screenshot and find the button' }).category, 'vision')
  assert.equal(classify({ text: 'take a screenshot' }).needs.vision, true)
  const short = classify({ text: 'hi' })
  assert.equal(short.complexity, 'trivial')
  assert.ok(short.confidence > 0.5)
})

test('simple work gets the fast route and complex work the reasoning route', () => {
  const { router } = makeRouter()
  const simple = router.route({ text: 'hello there', taskId: 't1' })
  assert.equal(simple.route?.provider, 'fast-co')
  assert.equal(simple.routeClass, 'fast')
  assert.equal(simple.taskId, 't1')

  const complex = router.route({ text: 'debug why the checkout fails' })
  assert.equal(complex.route?.provider, 'reason-co')
  assert.equal(complex.routeClass, 'reasoning')
})

test('vision work is routed only to a model that accepts images', () => {
  const { router } = makeRouter()
  const decision = router.route({ text: 'look at the screenshot and find the wallet button' })
  assert.equal(decision.routeClass, 'vision')
  assert.equal(decision.route?.provider, 'vision-co')
  const rejected = decision.candidates.filter(candidate => candidate.rejected !== undefined)
  assert.ok(rejected.some(candidate => /image/.test(candidate.rejected ?? '')))
})

test('a missing preferred class falls back instead of failing', () => {
  const { router } = makeRouter({ models: { reasoning: 'reason-co/reason-1' } })
  const decision = router.route({ text: 'hello' })
  assert.equal(decision.route?.provider, 'reason-co')
  assert.equal(decision.routeClass, 'fast')
  assert.ok(decision.reason.includes('fallback class'))
})

test('without any configured model the decision explains the gap', () => {
  const { router } = makeRouter({ models: {} })
  const decision = router.route({ text: 'hello' })
  assert.equal(decision.route, null)
  assert.match(decision.reason, /no route/)
})

test('a failing fast route escalates to reasoning, within the ladder', () => {
  const { router } = makeRouter({ routing: { maxEscalationsPerTask: 1, breakerFailureThreshold: 10, breakerCooldownMs: 1_000 } })
  const first = router.route({ text: 'hello', taskId: 't2' })
  assert.equal(first.routeClass, 'fast')
  const second = router.escalate({ text: 'hello', taskId: 't2' }, first, 'TIMEOUT')
  assert.equal(second?.routeClass, 'reasoning')
  assert.equal(second?.escalations, 1)
  assert.match(second?.reason ?? '', /escalated after TIMEOUT/)
  const third = router.escalate({ text: 'hello', taskId: 't2' }, second!, 'TIMEOUT')
  assert.equal(third, null)
})

test('repeated failures open the circuit breaker and move traffic', () => {
  let now = 1_000
  const { router } = makeRouter({}, () => now)
  const first = router.route({ text: 'hello', taskId: 't3' })
  const route = first.route!
  for (let attempt = 0; attempt < 2; attempt += 1) {
    router.recordAttempt({
      at: new Date(now).toISOString(),
      route,
      routeClass: 'fast',
      category: 'chat',
      ok: false,
      failureCode: 'TRANSPORT',
    })
  }
  assert.equal(router.breakerOpen(route), true)
  const moved = router.route({ text: 'hello', taskId: 't4' })
  assert.notEqual(moved.route?.model, 'fast-1')
  now += 2_000
  assert.equal(router.breakerOpen(route), false)
})

test('cost comes from the configured price list and is undefined without one', () => {
  const card = { provider: 'a', model: 'b', inputPerMillion: 2, outputPerMillion: 8 }
  assert.equal(estimateCost(card, { inputTokens: 1_000_000, outputTokens: 500_000 }), 6)
  assert.equal(estimateCost(undefined, { inputTokens: 1 }), undefined)
  assert.equal(estimateCost(card, { inputTokens: 0, outputTokens: 0 }), undefined)
  const cached = estimateCost({ ...card, cachedInputPerMillion: 0.5 }, { inputTokens: 1_000_000, cachedInputTokens: 1_000_000, outputTokens: 0 })
  assert.equal(cached, 0.5)
})

test('the service applies a decision to an agent and records the attempt', async () => {
  const engine = new AgentIntelligence({ config: makeConfig({ pricing: [{ provider: 'fast-co', model: 'fast-1', inputPerMillion: 1, outputPerMillion: 1 }] }), llm })
  const selections: unknown[] = []
  const agent = { model: { select: (selection: unknown) => { selections.push(selection) } } }
  const decision = engine.route({ text: 'hello', taskId: 't5' })
  const applied = await engine.applyToAgent(agent, decision)
  assert.equal(applied.applied, true)
  assert.deepEqual(selections[0], { provider: 'fast-co', model: 'fast-1' })
  const attempt = engine.recordAttempt({
    route: decision.route!,
    routeClass: decision.routeClass,
    category: decision.category,
    ok: true,
    taskId: 't5',
    usage: { inputTokens: 1_000, outputTokens: 1_000 },
  })
  assert.equal(attempt.costUsd, 0.002)
  assert.equal(engine.summary().metrics.successRate, 1)
  assert.equal(engine.budget('t5').costUsd, 0.002)
})

test('a budget limit reports exhaustion', () => {
  const engine = new AgentIntelligence({
    config: makeConfig({
      limits: { maxCostUsdPerTask: 0.001 },
      pricing: [{ provider: 'fast-co', model: 'fast-1', inputPerMillion: 1, outputPerMillion: 1 }],
    }),
    llm,
  })
  const decision = engine.route({ text: 'hello', taskId: 't6' })
  engine.recordAttempt({ route: decision.route!, routeClass: decision.routeClass, category: decision.category, ok: true, taskId: 't6', usage: { inputTokens: 1_000 } })
  assert.equal(engine.budget('t6').exhausted, true)
})
