import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_CONFIG, resolveConfig, resolveModelValue } from '../lib/core/index.js'

test('defaults are passive and change nothing by themselves', () => {
  const config = resolveConfig(undefined)
  assert.equal(config.mode, 'passive')
  assert.equal(config.routing.autoRoute, false)
  assert.equal(config.routing.maxEscalationsPerTask, 2)
  assert.deepEqual(config.models, {})
  assert.equal(config.features.modelRouting, true)
})

test('a full config keeps its values and fills the rest', () => {
  const config = resolveConfig({
    mode: 'managed',
    models: { fast: 'alpha/fast', reasoning: { provider: 'beta', model: 'deep', reasoningEffort: 'high' } },
    modelAliases: { quick: { provider: 'alpha', model: 'fast' } },
    routing: { maxEscalationsPerTask: 1 },
    limits: { maxCostUsdPerTask: 0.5 },
    pricing: [{ provider: 'alpha', model: 'fast', inputPerMillion: 1, outputPerMillion: 2 }],
  })
  assert.equal(config.mode, 'managed')
  assert.equal(config.routing.maxEscalationsPerTask, 1)
  assert.equal(config.routing.breakerFailureThreshold, DEFAULT_CONFIG.routing.breakerFailureThreshold)
  assert.deepEqual(config.models.reasoning, { provider: 'beta', model: 'deep', reasoningEffort: 'high' })
  assert.equal(config.limits.maxCostUsdPerTask, 0.5)
  assert.equal(config.pricing.length, 1)
})

test('invalid settings fail with the path and the reason', () => {
  assert.throws(() => resolveConfig({ mode: 'turbo' }), /config\.mode/)
  assert.throws(() => resolveConfig({ unknown: true }), /config\.unknown/)
  assert.throws(() => resolveConfig({ models: { turbo: 'a/b' } }), /models\.turbo/)
  assert.throws(() => resolveConfig({ routing: { maxEscalationsPerTask: -1 } }), /routing\.maxEscalationsPerTask/)
  assert.throws(() => resolveConfig({ routing: { weights: { success: Number.NaN } } }), /routing\.weights\.success/)
  assert.throws(() => resolveConfig({ limits: { maxConcurrentTasks: 0 } }), /limits\.maxConcurrentTasks/)
  assert.throws(() => resolveConfig({ pricing: [{ provider: 'a', model: 'b', inputPerMillion: -1, outputPerMillion: 1 }] }), /inputPerMillion/)
})

test('model values resolve through aliases, provider/model pairs, and objects', () => {
  const aliases = { quick: { provider: 'alpha', model: 'fast' } }
  assert.deepEqual(resolveModelValue('quick', aliases), { target: { provider: 'alpha', model: 'fast' } })
  assert.deepEqual(resolveModelValue('alpha/fast', aliases), { target: { provider: 'alpha', model: 'fast' } })
  assert.deepEqual(resolveModelValue({ provider: 'beta', model: 'deep' }, aliases), { target: { provider: 'beta', model: 'deep' } })
  assert.match(resolveModelValue('mystery', aliases).reason ?? '', /neither a known alias/)
  assert.match(resolveModelValue(undefined, aliases).reason ?? '', /no model configured/)
})

test('the resolved config is frozen', () => {
  const config = resolveConfig({})
  assert.equal(Object.isFrozen(config), true)
  assert.equal(Object.isFrozen(config.routing), true)
})
