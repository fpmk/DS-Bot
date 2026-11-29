import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CapabilityIndex,
  ExecutionEngine,
  MetricsStore,
  ModelRouter,
  RateTable,
  categoryOf,
  planTask,
  resolveConfig,
} from '../lib/core/index.js'
import type { ExecutionHost, PlanOperation } from '../lib/core/index.js'

const MODELS = [
  { provider: 'fast-co', id: 'fast-1', inputModalities: ['text'] },
  { provider: 'reason-co', id: 'reason-1', inputModalities: ['text'], reasoningEfforts: ['low', 'high'] },
]
const llm = {
  listProviders: () => ['fast-co', 'reason-co'],
  listModels: (provider: string) => MODELS.filter(model => model.provider === provider),
}

function makeEngine(host: ExecutionHost, overrides: Record<string, unknown> = {}) {
  const config = resolveConfig({
    mode: 'managed',
    models: { fast: 'fast-co/fast-1', reasoning: 'reason-co/reason-1' },
    pricing: [{ provider: 'fast-co', model: 'fast-1', inputPerMillion: 1, outputPerMillion: 1 }],
    ...overrides,
  })
  const capabilities = new CapabilityIndex(llm)
  capabilities.refresh()
  const metrics = new MetricsStore()
  const rates = new RateTable(config.pricing)
  const router = new ModelRouter({ config, capabilities, metrics, rates })
  const engine = new ExecutionEngine({ config, router, metrics, rates, host })
  return { engine, metrics, router, config }
}

test('the planner builds a plan without a model call', () => {
  assert.deepEqual(planTask('').operations, [])
  const simple = planTask('rename the file')
  assert.equal(simple.operations.length, 1)
  assert.equal(simple.operations[0]?.kind, 'llm')
  const verify = planTask('test checkout and verify it works')
  assert.equal(verify.operations.length, 2)
  assert.equal(verify.operations[1]?.kind, 'assert')
  const report = planTask('investigate and report the failure')
  assert.equal(report.operations.length, 2)
  assert.equal(categoryOf('debug why checkout fails'), 'debugging')
})

test('a simple plan runs one routed model call and prices it', async () => {
  const routes: string[] = []
  const host: ExecutionHost = {
    complete: async ({ route, prompt }) => {
      routes.push(`${route.provider}/${route.model}`)
      assert.equal(prompt, 'rename the file')
      return { text: 'done', usage: { inputTokens: 1_000, outputTokens: 1_000 } }
    },
  }
  const { engine, metrics } = makeEngine(host)
  const report = await engine.run({ objective: 'rename the file', taskId: 't1' })
  assert.equal(report.ok, true)
  assert.equal(report.llmCalls, 1)
  assert.equal(report.costUsd, 0.002)
  assert.deepEqual(routes, ['fast-co/fast-1'])
  assert.equal(report.steps[0]?.route?.model, 'fast-1')
  assert.equal(metrics.taskSpend('t1').attempts, 1)
})

test('a failed model call escalates to the reasoning route and succeeds', async () => {
  let calls = 0
  const routes: string[] = []
  const host: ExecutionHost = {
    complete: async ({ route }) => {
      calls += 1
      routes.push(`${route.provider}/${route.model}`)
      if (calls === 1) throw new Error('boom')
      return { text: 'recovered' }
    },
  }
  const { engine } = makeEngine(host)
  const report = await engine.run({ objective: 'do the thing', taskId: 't2' })
  assert.equal(report.ok, true)
  assert.equal(report.escalations, 1)
  assert.equal(report.steps[0]?.attempts, 2)
  assert.deepEqual(routes, ['fast-co/fast-1', 'reason-co/reason-1'])
})

test('a plan fails after its retries are spent and records the failed route', async () => {
  const host: ExecutionHost = { complete: async () => { throw new Error('provider down') } }
  const { engine, metrics } = makeEngine(host)
  const report = await engine.run({ objective: 'do the thing', taskId: 't3' })
  assert.equal(report.ok, false)
  assert.equal(report.steps[0]?.attempts, 2)
  assert.equal(report.failures[0]?.class, 'unknown')
  // Both attempts are recorded, so the breaker learns about the failing routes.
  assert.equal(metrics.taskSpend('t3').attempts, 2)
})

test('an assertion failure is deterministic and stops the plan', async () => {
  const plan = {
    version: 1 as const,
    objective: 'check',
    operations: [
      { id: 'a', kind: 'assert' as const, description: 'state is ready', check: () => ({ ok: false, detail: 'not ready' }) },
      { id: 'b', kind: 'llm' as const, description: 'never runs', prompt: 'x' },
    ],
  }
  const { engine } = makeEngine({})
  const report = await engine.run({ objective: 'check', plan, taskId: 't4' })
  assert.equal(report.ok, false)
  assert.equal(report.steps.length, 1)
  assert.equal(report.failures[0]?.class, 'assertion')
  assert.match(report.failures[0]?.message ?? '', /not ready/)
})

test('a call budget stops the plan before the second operation', async () => {
  const plan = {
    version: 1 as const,
    objective: 'two calls',
    operations: [
      { id: 'a', kind: 'llm' as const, description: 'first', prompt: 'one' },
      { id: 'b', kind: 'llm' as const, description: 'second', prompt: 'two' },
    ],
  }
  const host: ExecutionHost = { complete: async () => ({ text: 'ok' }) }
  const { engine } = makeEngine(host, { limits: { maxConcurrentTasks: 2, maxLlmCallsPerTask: 1 } })
  const report = await engine.run({ objective: 'two calls', plan, taskId: 't5' })
  assert.equal(report.ok, false)
  assert.equal(report.llmCalls, 1)
  assert.ok(report.failures.some(failure => failure.class === 'budget'))
})

test('operations sharing a batch run concurrently', async () => {
  let running = 0
  let peak = 0
  const host: ExecutionHost = {
    complete: async () => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise(resolve => setTimeout(resolve, 10))
      running -= 1
      return { text: 'ok' }
    },
  }
  const plan = {
    version: 1 as const,
    objective: 'parallel',
    operations: [
      { id: 'a', kind: 'llm' as const, description: 'one', prompt: '1', batch: 'x' },
      { id: 'b', kind: 'llm' as const, description: 'two', prompt: '2', batch: 'x' },
    ],
  }
  const { engine } = makeEngine(host)
  const report = await engine.run({ objective: 'parallel', plan, taskId: 't6' })
  assert.equal(report.ok, true)
  assert.equal(peak, 2)
})

test('a tool step feeds a later assertion through the shared state', async () => {
  let value = 0
  const host: ExecutionHost = {
    callTool: async (name) => {
      assert.equal(name, 'read_counter')
      value = 7
      return value
    },
  }
  const plan = {
    version: 1 as const,
    objective: 'read then check',
    operations: [
      { id: 'read', kind: 'tool' as const, description: 'read the counter', tool: { name: 'read_counter' } },
      {
        id: 'check',
        kind: 'assert' as const,
        description: 'the counter is seven',
        check: (state: { results: Record<string, unknown> }) => ({ ok: state.results.read === 7 }),
      },
    ],
  }
  const { engine } = makeEngine(host)
  const report = await engine.run({ objective: 'read then check', plan, taskId: 't7' })
  assert.equal(report.ok, true)
  assert.equal(value, 7)
})

test('a wait step uses the host clock', async () => {
  const slept: number[] = []
  const host: ExecutionHost = { sleep: async ms => { slept.push(ms) } }
  const operation: PlanOperation = { id: 'w', kind: 'wait', description: 'pause', waitMs: 250 }
  const { engine } = makeEngine(host)
  const report = await engine.run({ objective: 'pause', plan: { version: 1, objective: 'pause', operations: [operation] }, taskId: 't8' })
  assert.equal(report.ok, true)
  assert.deepEqual(slept, [250])
})

test('an objective without a route fails honestly instead of calling the host', async () => {
  const host: ExecutionHost = { complete: async () => ({ text: 'never' }) }
  const { engine } = makeEngine(host, { models: {} })
  const report = await engine.run({ objective: 'anything', taskId: 't9' })
  assert.equal(report.ok, false)
  assert.equal(report.llmCalls, 0)
  assert.match(report.failures[0]?.message ?? '', /no route/)
})
