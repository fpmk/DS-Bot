import assert from 'node:assert/strict'
import test from 'node:test'
import { Config, engineConfigFromRow, readRowConfig, updateGuiChoices } from '../lib/index.js'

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

test('a row that already carries the nested shape keeps it over form defaults', () => {
  // The settings schema fills every flat field, so a hand-written nested config arrives
  // beside form defaults; the nested intent has to survive that.
  const mapped = engineConfigFromRow({
    mode: 'assisted',
    autoRoute: true,
    fast: '',
    economy: '',
    reasoning: '',
    vision: '',
    maxCostUsdPerTask: 0,
    maxLlmCallsPerTask: 0,
    pricingJson: '',
    models: { fast: 'a/b' },
    routing: { autoRoute: false },
    limits: { maxLlmCallsPerTask: 7 },
    pricing: [{ provider: 'p', model: 'm', inputPerMillion: 1, outputPerMillion: 2 }],
  })
  assert.equal(mapped.mode, 'assisted')
  assert.deepEqual(mapped.models, { fast: 'a/b' })
  assert.equal((mapped.routing as { autoRoute: boolean }).autoRoute, false)
  assert.deepEqual(mapped.limits, { maxLlmCallsPerTask: 7 })
  assert.equal((mapped.pricing as unknown[]).length, 1)
})

interface RouteNode {
  type: string
  list?: Array<{ value: string; meta?: { description?: string } }>
}

const routeField = (field: string): RouteNode => (Config as unknown as { dict: Record<string, RouteNode> }).dict[field] as RouteNode
const offeredValues = (field: string): string[] => (routeField(field).list ?? []).map(node => node.value)
const offeredLabels = (field: string): string[] => (routeField(field).list ?? []).map(node => node.meta?.description ?? '')

test('the route fields start as free text and become selects over the served models', () => {
  assert.equal(routeField('fast').type, 'string')
  const changed = updateGuiChoices({ models: [{ provider: 'beta', model: 'two' }], current: { fast: 'gone/away' } })
  assert.equal(changed, true)
  assert.equal(routeField('fast').type, 'union')
  // Auto first, then the served model, then the route still in use so nothing changes silently.
  assert.deepEqual(offeredValues('fast'), ['', 'beta/two', 'gone/away'])
  assert.match(offeredLabels('fast')[0] ?? '', /Auto/)
  assert.match(offeredLabels('fast')[2] ?? '', /not connected now/)
  // The same catalog and routes mean nothing to rebuild.
  assert.equal(updateGuiChoices({ models: [{ provider: 'beta', model: 'two' }], current: { fast: 'gone/away' } }), false)
})

test('the vision route offers only models that take images', () => {
  updateGuiChoices({
    models: [{ provider: 'a', model: 'text-only' }, { provider: 'b', model: 'sees', images: true }],
  })
  assert.deepEqual(offeredValues('vision'), ['', 'b/sees'])
  assert.deepEqual(offeredValues('fast'), ['', 'a/text-only', 'b/sees'])
})

test('the decision route is a select too, and it maps from the form value', () => {
  updateGuiChoices({ models: [{ provider: 'beta', model: 'two' }] })
  assert.deepEqual(offeredValues('decision'), ['', 'beta/two'])
  const mapped = engineConfigFromRow({ decision: 'beta/two' })
  assert.deepEqual(mapped.models, { decision: 'beta/two' })
})

test('configured aliases stay selectable', () => {
  updateGuiChoices({ models: [], aliases: ['smart'] })
  assert.deepEqual(offeredValues('reasoning'), ['', 'smart'])
  assert.match(offeredLabels('reasoning')[1] ?? '', /Alias smart/)
})
