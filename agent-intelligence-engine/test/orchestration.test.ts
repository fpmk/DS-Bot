import assert from 'node:assert/strict'
import test from 'node:test'
import { TaskOrchestrator, TraceStore } from '../lib/core/index.js'
import type { ExecutionReport } from '../lib/core/index.js'

function report(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    version: 1,
    taskId: 't',
    objective: 'o',
    ok: true,
    startedAt: new Date(0).toISOString(),
    finishedAt: new Date(0).toISOString(),
    durationMs: 0,
    steps: [],
    costUsd: 0,
    llmCalls: 0,
    escalations: 0,
    failures: [],
    ...overrides,
  }
}

test('independent tasks respect the concurrency cap and all run', async () => {
  let running = 0
  let peak = 0
  const orchestrator = new TaskOrchestrator({
    concurrency: 2,
    execute: async task => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise(resolve => setTimeout(resolve, 10))
      running -= 1
      return report({ taskId: task.id, costUsd: 0.001, llmCalls: 2 })
    },
  })
  const result = await orchestrator.run([{ id: 'a', objective: 'one' }, { id: 'b', objective: 'two' }, { id: 'c', objective: 'three' }])
  assert.equal(result.ok, true)
  assert.equal(result.succeeded, 3)
  assert.equal(peak, 2)
  assert.equal(result.costUsd, 0.003)
  assert.equal(result.llmCalls, 6)
})

test('one task failing does not cancel the others', async () => {
  const orchestrator = new TaskOrchestrator({
    concurrency: 2,
    execute: async task => {
      if (task.id === 'b') throw new Error('provider exploded')
      return report({ taskId: task.id })
    },
  })
  const result = await orchestrator.run([{ id: 'a', objective: 'one' }, { id: 'b', objective: 'two' }, { id: 'c', objective: 'three' }])
  assert.equal(result.ok, false)
  assert.equal(result.succeeded, 2)
  assert.equal(result.failed, 1)
  assert.match(result.results.find(entry => entry.id === 'b')?.error ?? '', /provider exploded/)
})

test('a task over its own cost budget is reported as failed', async () => {
  const orchestrator = new TaskOrchestrator({ execute: async task => report({ taskId: task.id, costUsd: 0.5 }) })
  const result = await orchestrator.run([{ id: 'a', objective: 'expensive', maxCostUsd: 0.1 }])
  assert.equal(result.ok, false)
  assert.match(result.results[0]?.error ?? '', /exceeded the task budget/)
})

test('the trace store is bounded, filterable and summarised', () => {
  const traces = new TraceStore(3)
  traces.record({ taskId: 'a', kind: 'decision', name: 'route' })
  traces.record({ taskId: 'a', kind: 'attempt', name: 'call' })
  traces.record({ taskId: 'b', kind: 'error', name: 'boom' })
  traces.record({ taskId: 'b', kind: 'task-end' })
  assert.equal(traces.summary().events, 3)
  assert.equal(traces.list({ taskId: 'a' }).length, 1) // the first record fell off the ring
  assert.equal(traces.list({ kind: 'task-end' }).length, 1)
  assert.equal(traces.summary().byKind.find(entry => entry.kind === 'task-end')?.count, 1)
  traces.clear()
  assert.equal(traces.summary().events, 0)
})
