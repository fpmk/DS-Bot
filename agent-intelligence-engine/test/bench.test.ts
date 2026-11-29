import assert from 'node:assert/strict'
import test from 'node:test'
import { delegatedStrategy, fixedStrategy, runBenchmark } from '../lib/core/index.js'
import type { BenchModel, BenchWorkflow } from '../lib/core/index.js'

const fast = { provider: 'fast-co', model: 'flash' }
const strong = { provider: 'reason-co', model: 'pro' }

const models: BenchModel[] = [
  { route: fast, latencyMs: 100, costUsd: 0.001, quality: 0.5 },
  { route: strong, latencyMs: 900, costUsd: 0.02, quality: 0.95 },
]

const workflows: BenchWorkflow[] = [
  { id: 'hello', objective: 'say hello', difficulty: 0.3 },
  { id: 'debug', objective: 'debug why checkout fails', difficulty: 0.9 },
]

test('fixed strategies show their trade-off', () => {
  const [fastOnly, strongOnly] = runBenchmark({
    workflows,
    models,
    strategies: [
      fixedStrategy('fast', 'fast only', fast),
      fixedStrategy('strong', 'reasoning only', strong),
    ],
  })
  assert.equal(fastOnly?.successRate, 0.5)
  assert.equal(fastOnly?.latencyMs, 200)
  assert.equal(strongOnly?.successRate, 1)
  assert.equal(strongOnly?.costUsd, 0.04)
})

test('a routed strategy wins on cost per successful workflow', () => {
  const [fastOnly, strongOnly, routed] = runBenchmark({
    workflows,
    models,
    strategies: [
      fixedStrategy('fast', 'fast only', fast),
      fixedStrategy('strong', 'reasoning only', strong),
      delegatedStrategy('routed', 'routed', workflow => (workflow.difficulty > 0.6 ? strong : fast)),
    ],
  })
  assert.equal(routed?.successRate, 1)
  assert.equal(routed?.successes, 2)
  // Cheaper than reasoning-only for the same success rate, and better than fast-only.
  assert.ok((routed?.costUsd ?? Infinity) < (strongOnly?.costUsd ?? 0))
  assert.ok((routed?.successRate ?? 0) > (fastOnly?.successRate ?? 0))
  assert.ok((routed?.costPerSuccess ?? Infinity) < (strongOnly?.costPerSuccess ?? Infinity))
})

test('a strategy with no route is counted as unserved, not as a failure', () => {
  const [none] = runBenchmark({ workflows, models, strategies: [delegatedStrategy('none', 'no route', () => null)] })
  assert.equal(none?.calls, 0)
  assert.equal(none?.unserved, 2)
  assert.equal(none?.costPerSuccess, undefined)
})
