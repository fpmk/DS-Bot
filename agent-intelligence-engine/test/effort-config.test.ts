import assert from 'node:assert/strict'
import test from 'node:test'
import { engineConfigFromRow, routeWithEffort, updateGuiChoices } from '../lib/dsh/config-schema.js'

test('a route field plus its effort becomes the target the engine reads', () => {
  const config = engineConfigFromRow({
    mode: 'assisted',
    fast: 'legwork/deepseek-v4-1-flash-1017',
    fastEffort: 'low',
    reasoning: 'legwork-gemini/gemini-4-neon',
    reasoningEffort: 'max',
    economy: 'legwork/deepseek-v4-1-flash-1017',
    vision: 'legwork/deepseek-v4-1-flash-1017',
    decision: 'legwork-gemini/gemini-4-neon',
    decisionEffort: 'high',
  }) as { models: Record<string, unknown> }
  assert.deepEqual(config.models.fast, {
    provider: 'legwork', model: 'deepseek-v4-1-flash-1017', reasoningEffort: 'low',
  })
  assert.deepEqual(config.models.reasoning, {
    provider: 'legwork-gemini', model: 'gemini-4-neon', reasoningEffort: 'max',
  })
  assert.deepEqual(config.models.decision, {
    provider: 'legwork-gemini', model: 'gemini-4-neon', reasoningEffort: 'high',
  })
  // No effort chosen: the plain route stays a string, so nothing changes for a host that
  // has no efforts to offer.
  assert.equal(config.models.economy, 'legwork/deepseek-v4-1-flash-1017')
  assert.equal(config.models.vision, 'legwork/deepseek-v4-1-flash-1017')
})

test('a hand-written nested route keeps its own effort', () => {
  const config = engineConfigFromRow({
    fast: 'legwork/deepseek-v4-1-flash-1017',
    fastEffort: 'low',
    models: { fast: { provider: 'other', model: 'cheap', reasoningEffort: 'medium' } },
  }) as { models: Record<string, unknown> }
  assert.deepEqual(config.models.fast, { provider: 'other', model: 'cheap', reasoningEffort: 'medium' })
})

test('an alias stays an alias even when an effort is set beside it', () => {
  assert.equal(routeWithEffort('cheap-route', 'max'), 'cheap-route')
  assert.deepEqual(routeWithEffort('a/b', 'max'), { provider: 'a', model: 'b', reasoningEffort: 'max' })
  assert.equal(routeWithEffort('a/b', ''), 'a/b')
})

test('the settings form offers the efforts the catalog advertises, plus the model default', () => {
  // A fresh union is rebuilt from the catalog; the call must accept it and say it changed.
  assert.equal(updateGuiChoices({
    models: [
      { provider: 'legwork', model: 'flash', efforts: ['low', 'medium'] },
      { provider: 'legwork-gemini', model: 'neon', efforts: ['high', 'max'], images: true },
    ],
    currentEfforts: { fast: 'low', reasoning: 'max' },
  }), true)
  // Idempotent: the same choices do not rebuild the form again.
  assert.equal(updateGuiChoices({
    models: [
      { provider: 'legwork', model: 'flash', efforts: ['low', 'medium'] },
      { provider: 'legwork-gemini', model: 'neon', efforts: ['high', 'max'], images: true },
    ],
    currentEfforts: { fast: 'low', reasoning: 'max' },
  }), false)
})
