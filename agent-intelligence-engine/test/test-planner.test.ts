import assert from 'node:assert/strict'
import test from 'node:test'
import { buildTestPlanPrompt, parseTestPlan, planTest, runTestPlan, templatePlan } from '../lib/core/index.js'
import type { BrowserDriver, Snapshot } from '../lib/browser/index.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

function page(url = 'https://example.test/app'): Snapshot {
  return { url, title: 'App', viewport, elements: [], dialogs: [] }
}

class FakeDriver implements BrowserDriver {
  value = page()
  actions: string[] = []
  shots = 0

  async goto(url: string): Promise<void> {
    this.actions.push(`goto:${url}`)
    this.value = { ...this.value, url }
  }

  async snapshot(): Promise<Snapshot> {
    return this.value
  }

  async click(target: { ref?: string }): Promise<void> {
    this.actions.push(`click:${target.ref ?? '?'}`)
  }

  async type(): Promise<void> {}
  async press(key: string): Promise<void> {
    this.actions.push(`press:${key}`)
  }
  async scroll(): Promise<void> {}
  async screenshot() {
    this.shots += 1
    return { data: '', mediaType: 'image/png' as const, viewport, fullPage: false }
  }
  async evaluateText(): Promise<string> {
    return 'ready'
  }
}

test('the planner prompt states the objective, start URL and JSON shape', () => {
  const prompt = buildTestPlanPrompt({ objective: 'connect the wallet', baseUrl: 'https://example.test' })
  assert.match(prompt, /connect the wallet/)
  assert.match(prompt, /https:\/\/example\.test/)
  assert.match(prompt, /"steps"/)
  assert.match(prompt, /Do not invent selectors/)
})

test('a model plan is validated into executable steps', () => {
  const text = JSON.stringify({
    steps: [
      { action: 'goto', url: 'https://example.test/wallet' },
      { action: 'click', target: { role: 'button', name: 'Connect' }, description: 'connect' },
      { action: 'type', target: { role: 'textbox', name: 'Email' }, text: 'a@b.test' },
      { action: 'expect', condition: { kind: 'url', contains: '/done' }, description: 'finished' },
      { action: 'runScript', code: 'alert(1)' },
    ],
  })
  const parsed = parseTestPlan(text, { objective: 'connect the wallet' })
  assert.equal(parsed.error, undefined)
  assert.equal(parsed.plan?.source, 'model')
  assert.deepEqual(parsed.plan?.steps.map(step => step.action), ['goto', 'click', 'type', 'expect'])
  assert.deepEqual(parsed.plan?.steps[3]?.condition, { kind: 'url', contains: '/done' })
})

test('an unusable plan reports why and never executes invented code', () => {
  assert.match(parseTestPlan('not json', { objective: 'x' }).error ?? '', /no steps list/)
  assert.match(parseTestPlan('{"steps":[{"action":"runScript","code":"x"}]}', { objective: 'x' }).error ?? '', /no step/)
  const custom = parseTestPlan(JSON.stringify({ steps: [{ action: 'expect', condition: { kind: 'custom' } }] }), { objective: 'x' })
  assert.equal(custom.plan, undefined)
})

test('planTest falls back to a template when the model fails', async () => {
  const failed = await planTest({
    objective: 'check the page',
    baseUrl: 'https://example.test/app',
    complete: async () => { throw new Error('planner down') },
  })
  assert.equal(failed.usedModel, false)
  assert.match(failed.error ?? '', /planner down/)
  assert.equal(failed.plan.source, 'template')
  assert.deepEqual(failed.plan.steps.map(step => step.action), ['goto', 'expect'])
})

test('planTest uses the model answer when it is valid', async () => {
  const result = await planTest({
    objective: 'open settings',
    baseUrl: 'https://example.test/app',
    complete: async () => ({ text: JSON.stringify({ steps: [{ action: 'goto', url: 'https://example.test/app' }] }) }),
  })
  assert.equal(result.usedModel, true)
  assert.equal(result.plan.source, 'model')
})

test('a template plan without a start URL has no executable step', () => {
  assert.deepEqual(templatePlan('check').steps, [])
})

test('a plan runs with code-driven assertions, evidence and clean classification', async () => {
  const driver = new FakeDriver()
  driver.value = page('https://example.test/app')
  const plan = {
    version: 1 as const,
    objective: 'reach the app',
    source: 'model' as const,
    steps: [
      { action: 'goto' as const, description: 'open', url: 'https://example.test/app' },
      { action: 'expect' as const, description: 'still on the app', condition: { kind: 'url' as const, contains: '/app' } },
    ],
  }
  const report = await runTestPlan({ plan, driver, evidence: true })
  assert.equal(report.ok, true)
  assert.equal(report.steps.length, 2)
  assert.equal(report.evidenceCount, 2)
  assert.equal(driver.shots, 2)
  assert.deepEqual(driver.actions, ['goto:https://example.test/app'])
})

test('a failing expectation is classified as an application defect', async () => {
  const driver = new FakeDriver()
  const plan = {
    version: 1 as const,
    objective: 'shows a receipt',
    source: 'model' as const,
    steps: [{ action: 'expect' as const, description: 'receipt visible', condition: { kind: 'text' as const, contains: 'receipt' }, timeoutMs: 1 }],
  }
  const report = await runTestPlan({ plan, driver, evidence: false })
  assert.equal(report.ok, false)
  assert.equal(report.classification, 'application')
})
