import assert from 'node:assert/strict'
import test from 'node:test'
import { engineConfigFromRow, readRowConfig } from '../lib/index.js'

test('volatile field wrappers are read as plain values', () => {
  const values = readRowConfig({
    mode: { get: () => 'assisted' },
    fast: { get: () => 'deepseek/flash' },
    pricingJson: '[]',
    maxCostUsdPerTask: { get: () => 0.5 },
  })
  assert.deepEqual(values, { mode: 'assisted', fast: 'deepseek/flash', pricingJson: '[]', maxCostUsdPerTask: 0.5 })
  const mapped = engineConfigFromRow(values)
  assert.equal(mapped.mode, 'assisted')
  assert.deepEqual(mapped.models, { fast: 'deepseek/flash' })
  assert.deepEqual(mapped.limits, { maxCostUsdPerTask: 0.5 })
})

test('the form-friendly row config maps to the engine config', () => {
  const mapped = engineConfigFromRow({
    mode: 'assisted',
    autoRoute: false,
    fast: 'deepseek/flash',
    reasoning: 'deepseek/pro',
    vision: '',
    maxCostUsdPerTask: 0.25,
    maxLlmCallsPerTask: 40,
  })
  assert.equal(mapped.mode, 'assisted')
  assert.deepEqual(mapped.models, { fast: 'deepseek/flash', reasoning: 'deepseek/pro' })
  assert.deepEqual(mapped.routing, { autoRoute: false })
  assert.deepEqual(mapped.limits, { maxCostUsdPerTask: 0.25, maxLlmCallsPerTask: 40 })
  assert.deepEqual(mapped.pricing, [])
})

test('an empty form leaves routes derived and budgets unset', () => {
  const mapped = engineConfigFromRow({})
  assert.deepEqual(mapped.models, {})
  assert.equal(mapped.limits, undefined)
  assert.equal(mapped.routing.autoRoute, true)
})

test('price cards are JSON and a broken value is named, not swallowed', () => {
  const mapped = engineConfigFromRow({ pricingJson: '[{"provider":"p","model":"m","inputPerMillion":1,"outputPerMillion":2}]' })
  assert.equal((mapped.pricing as unknown[]).length, 1)
  assert.throws(() => engineConfigFromRow({ pricingJson: '{oops' }), /pricingJson/)
  assert.throws(() => engineConfigFromRow({ pricingJson: '{"not":"an array"}' }), /pricingJson/)
})

test('a row that already carries the nested shape passes through', () => {
  const nested = { mode: 'managed', models: { fast: 'a/b' }, routing: { autoRoute: false }, pricing: [] }
  assert.equal(engineConfigFromRow(nested), nested)
})
