import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AgentIntelligence,
  CapabilityIndex,
  SILENT_LOGGER,
  buildExecutionPlanPrompt,
  deriveRoutes,
  parseExecutionPlan,
  resolveConfig,
} from '../lib/core/index.js'
import type { RouteTarget } from '../lib/core/index.js'

const MODELS = [
  { provider: 'fast-co', id: 'fast-1', inputModalities: ['text'] },
  { provider: 'reason-co', id: 'reason-1', inputModalities: ['text'], reasoningEfforts: ['low', 'high'] },
]
const llm = {
  listProviders: () => ['fast-co', 'reason-co'],
  listModels: (provider: string) => MODELS.filter(model => model.provider === provider),
}

function engineWith(models: Record<string, string>) {
  return new AgentIntelligence({
    config: resolveConfig({ mode: 'managed', models }),
    logger: SILENT_LOGGER,
    llm,
  })
}

test('a decision route is its own class, configured or derived', () => {
  const config = resolveConfig({ models: { decision: 'reason-co/reason-1' } })
  assert.deepEqual(config.models.decision, 'reason-co/reason-1')
  assert.throws(() => resolveConfig({ models: { deciding: 'a/b' } }), /unknown route class/)
  const capabilities = new CapabilityIndex(llm)
  capabilities.refresh()
  // Nothing explicit: the most capable instruction follower the host serves decides.
  assert.deepEqual(deriveRoutes(capabilities).decision, { provider: 'reason-co', model: 'reason-1' })
})

test('a task is planned by the decision model and the plan is what runs', async () => {
  const engine = engineWith({ decision: 'reason-co/reason-1', fast: 'fast-co/fast-1' })
  const calls: Array<{ prompt: string; route: RouteTarget }> = []
  engine.useHost({
    complete: async ({ prompt, route }) => {
      calls.push({ prompt, route })
      if (calls.length === 1) {
        return { text: '```json\n{"operations":[{"kind":"llm","description":"write the answer","prompt":"answer the objective"}]}\n```' }
      }
      return { text: 'done' }
    },
  })
  const report = await engine.execute({ objective: 'summarise the release notes', taskId: 't1' })
  assert.equal(report.ok, true)
  assert.equal(calls.length, 2, 'one planning call, then the planned model step')
  assert.equal(calls[0]!.prompt, buildExecutionPlanPrompt('summarise the release notes'))
  assert.deepEqual(calls[0]!.route, { provider: 'reason-co', model: 'reason-1' })
  assert.deepEqual(report.steps.map(step => step.description), ['write the answer'])
})

test('a malformed plan falls back to the deterministic plan instead of failing', async () => {
  const engine = engineWith({ decision: 'reason-co/reason-1', fast: 'fast-co/fast-1' })
  const calls: string[] = []
  engine.useHost({
    complete: async ({ prompt }) => {
      calls.push(prompt)
      return { text: calls.length === 1 ? 'I would start by reading the logs.' : 'answer' }
    },
  })
  const report = await engine.execute({ objective: 'answer the question', taskId: 't2' })
  assert.equal(report.ok, true)
  assert.equal(calls.length, 2)
  assert.equal(report.steps[0]?.description, 'answer the objective')
})

test('without a host model call the plan is still built, and says why it could not run', async () => {
  const engine = engineWith({ fast: 'fast-co/fast-1' })
  const report = await engine.execute({ objective: 'answer the question', taskId: 't3' })
  assert.equal(report.steps[0]?.description, 'answer the objective')
  assert.equal(report.ok, false)
  assert.equal(report.failures[0]?.class, 'host')
})

test('the plan parser keeps only steps the engine can run itself', () => {
  const parsed = parseExecutionPlan(JSON.stringify({
    operations: [
      { kind: 'llm', description: 'ask', prompt: 'do it' },
      { kind: 'tool', description: 'run rm -rf', tool: { name: 'bash' } },
      { kind: 'wait', description: 'pause', waitMs: 5 },
      { kind: 'llm', description: 'empty prompt', prompt: '   ' },
    ],
  }), 'objective')
  assert.deepEqual(parsed?.operations.map(operation => operation.kind), ['llm', 'wait'])
  assert.equal(parseExecutionPlan('no json at all', 'objective'), undefined)
  assert.equal(parseExecutionPlan('{"operations":[]}', 'objective'), undefined)
})
