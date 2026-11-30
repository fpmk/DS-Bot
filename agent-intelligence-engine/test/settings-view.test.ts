import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveConfig } from '../lib/core/index.js'
import { buildSettingsView, settingsViewPayload } from '../lib/settings/view.js'

const config = resolveConfig({
  mode: 'assisted',
  models: { fast: 'alpha/one', reasoning: 'beta/two' },
  routing: { autoRoute: false },
  limits: { maxCostUsdPerTask: 0.25, maxLlmCallsPerTask: 40 },
})

const models = [
  { provider: 'alpha', model: 'one' },
  { provider: 'alpha', model: 'two' },
  { provider: 'beta', model: 'two' },
  { provider: 'gamma', model: 'three' },
]

test('the settings card carries the current configuration and asks for one submit', () => {
  const view = buildSettingsView(config, { models }) as { type: string; children: Array<Record<string, unknown>> }
  assert.equal(view.type, 'stack')
  const byId = new Map(view.children.filter(node => typeof node.id === 'string').map(node => [node.id, node]))
  assert.equal((byId.get('mode') as { value?: string }).value, 'assisted')
  assert.equal((byId.get('autoRoute') as { value?: boolean }).value, false)
  assert.equal((byId.get('fastRoute') as { value?: string }).value, 'alpha/one')
  assert.equal((byId.get('reasoningRoute') as { value?: string }).value, 'beta/two')
  assert.equal((byId.get('visionRoute') as { value?: string }).value, '')
  assert.equal((byId.get('decisionRoute') as { value?: string }).value, '')
  assert.equal((byId.get('maxCost') as { value?: number }).value, 0.25)
  assert.equal((byId.get('maxCalls') as { value?: number }).value, 40)
  assert.equal((byId.get('save') as { type?: string }).type, 'submit')
})

test('route choices hold Auto, the current value and at most eight options total', () => {
  const many = Array.from({ length: 20 }, (_, index) => ({ provider: 'p', model: `m${index}` }))
  const view = buildSettingsView(config, { models: many }) as { children: Array<Record<string, unknown>> }
  const fast = view.children.find(node => node.id === 'fastRoute') as { options: Array<{ value: string }> }
  assert.ok(fast.options.length <= 8, `option count ${fast.options.length}`)
  assert.deepEqual(fast.options[0], { label: 'Auto — derive from the served models', value: '' })
  assert.equal(fast.options[1]?.value, 'alpha/one')
  const ids = view.children.filter(node => typeof node.id === 'string').map(node => node.id)
  assert.equal(new Set(ids).size, ids.length)
})

test('the payload tells the Bot how to render and how to map the answer', () => {
  const payload = settingsViewPayload(config, { models })
  const text = JSON.stringify(payload)
  assert.match(payload.instructions as string, /show_view/)
  assert.match(payload.instructions as string, /aie_config/)
  // A card the user saved must outlive the process, not just the turn.
  assert.match(payload.instructions as string, /persist: true/)
  assert.deepEqual((payload.show_view as { title: string }).title, 'Agent Intelligence Engine')
  const mapping = payload.mapping as Record<string, string>
  for (const key of ['mode', 'autoRoute', 'fastRoute', 'economyRoute', 'reasoningRoute', 'visionRoute', 'maxCost', 'maxCalls']) {
    assert.ok(mapping[key], `mapping covers ${key}`)
  }
  assert.ok(Buffer.byteLength(text) < 8 * 1024, 'the blueprint stays under the 8 KiB view limit')
})

test('the card still renders when no catalog model is known', () => {
  const view = buildSettingsView(config, { models: [] }) as { children: Array<Record<string, unknown>> }
  const fast = view.children.find(node => node.id === 'fastRoute') as { options: Array<{ value: string }> }
  assert.deepEqual(fast.options.map(option => option.value), ['', 'alpha/one'])
})
