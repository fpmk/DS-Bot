import assert from 'node:assert/strict'
import test from 'node:test'
import { buildDashboardView, dashboardPayload } from '../lib/index.js'

const health = (overrides: Record<string, unknown> = {}) => ({
  state: 'ok',
  mode: 'assisted',
  version: '0.1.0',
  apiVersion: 1,
  capabilities: { llm: true, agents: true, dsBot: true, pricingCards: 0 },
  modelsKnown: 2,
  breakersOpen: 0,
  checkedAt: '2026-11-30T06:38:46.000Z',
  ...overrides,
})

const metrics = (overrides: Record<string, unknown> = {}) => ({
  attempts: 3,
  successes: 3,
  successRate: 1,
  decisions: 4,
  costUsd: 0.0123,
  pricedAttempts: 0,
  byRoute: [],
  byClass: [],
  ...overrides,
})

const recent = [
  {
    at: '2026-11-30T06:00:00.000Z',
    route: { provider: 'legwork', model: 'deepseek-v4-1-flash-1017' },
    routeClass: 'fast',
    category: 'chat',
    ok: true,
  },
  {
    at: '2026-11-30T06:10:00.000Z',
    route: { provider: 'legwork-gemini', model: 'gemini-4-neon' },
    routeClass: 'reasoning',
    category: 'debugging',
    ok: false,
    failureCode: 'TURN_ERROR',
  },
]

function view(overrides: Record<string, unknown> = {}) {
  return buildDashboardView({
    mode: 'assisted',
    health: health() as never,
    models: { fast: 'legwork/deepseek-v4-1-flash-1017' },
    derived: {},
    breakers: [],
    metrics: metrics() as never,
    recent: recent as never,
    ...overrides,
  }) as { children: Array<Record<string, unknown>> }
}

test('the dashboard shows the counters, the routes in effect and the last turns', () => {
  const card = view()
  const row = card.children.find(node => node.type === 'row') as { children: Array<{ label: string; value: string }> }
  assert.deepEqual(row.children.map(entry => `${entry.label}=${entry.value}`), [
    'Completed turns=3',
    'Route decisions=4',
    'Success=100%',
    'Estimated cost=$0.01',
  ])
  const routes = card.children.filter(node => node.type === 'table')[0] as { rows: string[][] }
  assert.deepEqual(routes.rows[0], ['Fast', 'legwork/deepseek-v4-1-flash-1017', '0', '—'])
  assert.equal(routes.rows[2]?.[1], 'auto — not configured', 'an unset class says so instead of looking routed')
  const turns = card.children.filter(node => node.type === 'table')[1] as { rows: string[][] }
  // Newest first, and a failure names its code.
  assert.deepEqual(turns.rows[0], ['06:10', 'reasoning', 'legwork-gemini/gemini-4-neon', 'failed (TURN_ERROR)'])
  assert.equal(turns.rows[1]?.[3], 'ok')
})

test('an engine that routes nothing says why instead of looking healthy', () => {
  const passive = view({ mode: 'passive' })
  const warnings = passive.children.filter(node => node.type === 'callout')
  assert.equal(warnings.length, 1)
  assert.match(String(warnings[0]?.text), /Passive mode/)

  const blind = view({ health: health({ modelsKnown: 0 }) as never })
  assert.match(String(blind.children.find(node => node.type === 'callout')?.text), /No model catalog yet/)

  const open = view({ breakers: [{}] })
  assert.match(String(open.children.find(node => node.type === 'callout')?.text), /circuit breaker/)
})

test('the payload tells the Bot to draw the card and not wait for an answer', () => {
  const payload = dashboardPayload({
    mode: 'assisted',
    health: health() as never,
    models: {},
    derived: {},
    breakers: [],
    metrics: metrics() as never,
    recent: [],
  }) as { instructions: string; show_view: { title: string; view: { type: string } } }
  assert.match(payload.instructions, /show_view/)
  assert.match(payload.instructions, /no await_reply/)
  assert.equal(payload.show_view.title, 'Agent Intelligence Engine')
  assert.equal(payload.show_view.view.type, 'stack')
})
