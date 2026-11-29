import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyTestFailure, runUiTest, TestRunner } from '../lib/testing/index.js'
import type { BrowserDriver, Snapshot } from '../lib/browser/index.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

class FakeDriver implements BrowserDriver {
  value: Snapshot
  opened: string[] = []
  shots = 0
  failGoto?: Error

  constructor(value: Snapshot) {
    this.value = value
  }

  async goto(url: string): Promise<void> {
    if (this.failGoto !== undefined) throw this.failGoto
    this.opened.push(url)
    this.value = { ...this.value, url }
  }

  async snapshot(): Promise<Snapshot> {
    return this.value
  }

  async click(): Promise<void> {}
  async type(): Promise<void> {}
  async press(): Promise<void> {}
  async scroll(): Promise<void> {}
  async screenshot() {
    this.shots += 1
    return { data: '', mediaType: 'image/png' as const, viewport, fullPage: false }
  }
  async evaluateText(): Promise<string> {
    return 'ready'
  }
}

function page(url = 'https://example.test/app'): Snapshot {
  return { url, title: 'App', viewport, elements: [], dialogs: [] }
}

test('failures are classified from deterministic signals', () => {
  assert.equal(classifyTestFailure(new Error('net::ERR_NAME_NOT_RESOLVED')), 'network')
  assert.equal(classifyTestFailure(new Error("Executable doesn't exist")), 'environment')
  assert.equal(classifyTestFailure(new Error('expected element to be visible')), 'application')
  assert.equal(classifyTestFailure(new Error('timed out after 5000ms')), 'infrastructure')
  assert.equal(classifyTestFailure(new Error('odd')), 'uncertain')
})

test('the runner stops at the first failure and reports the class', async () => {
  const runner = new TestRunner()
  const report = await runner.run({
    objective: 'two steps',
    steps: [
      { id: 'a', description: 'first', run: async () => ({ ok: true, evidence: { shot: 1 } }) },
      { id: 'b', description: 'second', run: async () => ({ ok: false, detail: 'expected button to be visible', failureClass: 'application' }) },
      { id: 'c', description: 'never', run: async () => ({ ok: true }) },
    ],
  })
  assert.equal(report.ok, false)
  assert.equal(report.classification, 'application')
  assert.deepEqual(report.steps.map(step => step.id), ['a', 'b'])
  assert.equal(report.evidenceCount, 1)
})

test('a thrown navigation error is classified and stops the run', async () => {
  const driver = new FakeDriver(page())
  driver.failGoto = new Error('net::ERR_CONNECTION_REFUSED')
  const report = await runUiTest({ objective: 'reach the app', driver, baseUrl: 'https://down.test', checks: [] })
  assert.equal(report.ok, false)
  assert.equal(report.classification, 'network')
  assert.deepEqual(report.steps.map(step => step.id), ['navigate'])
})

test('a planned UI test verifies checks in code and captures evidence', async () => {
  const driver = new FakeDriver(page())
  const report = await runUiTest({
    objective: 'the app is ready',
    driver,
    baseUrl: 'https://example.test/app',
    evidence: true,
    checks: [
      { description: 'url is the app', condition: { kind: 'url', contains: '/app' } },
      { description: 'the page says ready', condition: { kind: 'text', contains: 'ready' } },
    ],
  })
  assert.equal(report.ok, true)
  assert.equal(report.steps.length, 3)
  assert.equal(report.evidenceCount, 2)
  assert.deepEqual(driver.opened, ['https://example.test/app'])
  assert.equal(driver.shots, 2)
})

test('a failed check is an application defect, not a network one', async () => {
  const driver = new FakeDriver(page())
  const report = await runUiTest({
    objective: 'flow works',
    driver,
    checks: [{ description: 'shows a receipt', condition: { kind: 'text', contains: 'receipt' }, timeoutMs: 1 }],
  })
  assert.equal(report.ok, false)
  assert.equal(report.classification, 'application')
  assert.equal(report.steps.length, 1)
})
