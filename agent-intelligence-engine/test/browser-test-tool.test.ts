import assert from 'node:assert/strict'
import test from 'node:test'
import { browserProviderSpec } from '../lib/ds-bot/browser.js'
import type { Measurement, MeasureSpec, RunDiagnostics, Snapshot, Target } from '../lib/browser/index.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

function page(elements: Snapshot['elements'] = [{
  ref: 'e1',
  role: 'button',
  name: 'Pay',
  tag: 'button',
  bbox: { x: 10, y: 10, width: 320, height: 200 },
  visible: true,
  enabled: true,
  inViewport: true,
}]): Snapshot {
  return { url: 'https://example.test/app', title: 'App', viewport, elements, dialogs: [] }
}

class FakeSession {
  value = page()
  text = 'receipt printed'
  actions: string[] = []
  shots = 0
  diagnosticsValue: RunDiagnostics = { console: [], pageErrors: [], failedRequests: [] }
  measured: Array<Record<string, unknown>> = []

  async goto(url: string): Promise<void> {
    this.actions.push(`goto:${url}`)
    this.value = { ...this.value, url }
  }

  async snapshot(): Promise<Snapshot> {
    return this.value
  }

  async click(target: Target): Promise<void> {
    this.actions.push(`click:${target.ref ?? target.name ?? '?'}`)
  }

  async type(_target: Target, text: string): Promise<void> {
    this.actions.push(`type:${text}`)
  }

  async press(key: string): Promise<void> {
    this.actions.push(`press:${key}`)
  }

  async scroll(): Promise<void> {
    this.actions.push('scroll')
  }

  async screenshot() {
    this.shots += 1
    return { data: 'cG5n', mediaType: 'image/png' as const, viewport, fullPage: false }
  }

  async evaluateText(): Promise<string> {
    return this.text
  }

  async measure(spec: MeasureSpec): Promise<Measurement> {
    this.measured.push(spec as unknown as Record<string, unknown>)
    if (spec.measure === 'geometry') return { measure: 'geometry', ok: true, detail: 'width is 320 px', values: { width: 320 } }
    if (spec.measure === 'scroll') return { measure: 'scroll', ok: true, detail: 'no overflow', values: { deltaX: 0, deltaY: 0 } }
    return { measure: spec.measure, ok: true, detail: 'measured', values: {} }
  }

  diagnostics(): RunDiagnostics {
    return this.diagnosticsValue
  }

  async setViewport(size: { width: number; height: number }): Promise<void> {
    this.actions.push(`viewport:${size.width}x${size.height}`)
  }

  async close(): Promise<void> {}
}

function tool(name = 'aie_browser_test') {
  const spec = browserProviderSpec() as {
    toolDefs: Array<{ name: string; execute: (args: Record<string, unknown>, env: unknown) => unknown }>
  }
  const found = spec.toolDefs.find(entry => entry.name === name)
  assert.ok(found, `tool ${name} exists`)
  return found
}

const run = async (args: Record<string, unknown>, session: FakeSession): Promise<Record<string, unknown>> =>
  JSON.parse(String(await tool().execute(args, { session, botId: 'b' }))) as Record<string, unknown>

test('a check returns the numbers it declared', async () => {
  const session = new FakeSession()
  const result = await run({
    objective: 'the card matches the coupon',
    checks: [
      {
        description: 'url and measured width',
        condition: { kind: 'url', contains: '/app' },
        measurements: [{ measure: 'geometry', target: { ref: 'e1' }, of: 'width' }],
      },
    ],
    evidence: false,
  }, session)
  assert.equal(result.ok, true)
  const measured = result.measurements as Array<{ check: string; results: Measurement[] }>
  assert.equal(measured.length, 1)
  assert.equal(measured[0]?.check, 'url and measured width')
  assert.equal(measured[0]?.results[0]?.values.width, 320)
  assert.equal(session.measured.length, 1, 'the declared measurement was read from the driver')
})

test('a declared flow runs in the same call and reports per-step numbers', async () => {
  const session = new FakeSession()
  session.diagnosticsValue = {
    console: [{ level: 'error', text: 'TypeError: slow', at: 1 }],
    pageErrors: [],
    failedRequests: [{ url: 'https://api.test/slow', method: 'POST', failure: 'net::ERR_TIMED_OUT', at: 2 }],
  }
  const result = await run({
    objective: 'pay with the coupon',
    steps: [
      { op: 'open', url: 'https://example.test/app' },
      { op: 'act', action: 'click', target: { ref: 'e1' } },
      { op: 'act', action: 'press', key: 'Escape' },
      { op: 'viewport', width: 1920, height: 1080 },
      {
        op: 'assert',
        condition: { kind: 'element', target: { ref: 'e1' }, state: 'visible' },
        measurements: [{ measure: 'scroll', axis: 'x' }],
        timeoutMs: 500,
      },
      { op: 'shot' },
    ],
  }, session)
  assert.equal(result.ok, true)
  const flow = result.flow as { ok: boolean; steps: Array<{ op: string; ok: boolean; measurements?: Measurement[]; screenshot?: { data: string } }> }
  assert.equal(flow.ok, true)
  assert.deepEqual(flow.steps.map(step => step.op), ['open', 'act', 'act', 'viewport', 'assert', 'shot'])
  assert.equal(flow.steps[4]?.measurements?.[0]?.values.deltaX, 0)
  assert.equal(flow.steps[5]?.screenshot?.data, 'cG5n')
  assert.deepEqual(session.actions, [
    'goto:https://example.test/app',
    'click:e1',
    'press:Escape',
    'viewport:1920x1080',
  ])
  assert.equal(session.shots, 1, 'only the shot step captured a screenshot')
  const diagnostics = result.diagnostics as RunDiagnostics
  assert.equal(diagnostics.console.length, 1)
  assert.equal(diagnostics.failedRequests[0]?.url, 'https://api.test/slow')
})

test('a console condition fails the check and keeps the numbers', async () => {
  const session = new FakeSession()
  session.diagnosticsValue = {
    console: [{ level: 'error', text: 'Uncaught (in promise) boom', at: 1 }],
    pageErrors: [{ message: 'boom', at: 2 }],
    failedRequests: [],
  }
  const result = await run({
    objective: 'no page errors',
    checks: [
      {
        description: 'clean console',
        condition: { kind: 'console', errors: true, failedRequests: true },
        measurements: [{ measure: 'count', of: 'console-errors' }],
      },
    ],
    evidence: false,
  }, session)
  assert.equal(result.ok, false)
  assert.equal(result.classification, 'application')
  const measured = result.measurements as Array<{ results: Measurement[] }>
  assert.equal(measured[0]?.results[0]?.values['console-errors'], 1)
  assert.equal(measured[0]?.results[0]?.ok, false)
})

test('an unsupported measurement fails the call with a problem, not a silent pass', async () => {
  const session = new FakeSession()
  const result = await run({
    objective: 'bad measurement',
    checks: [{
      description: 'width',
      condition: { kind: 'url', contains: '/app' },
      measurements: [{ measure: 'style', target: { ref: 'e1' }, properties: ['color'] }],
    }],
    evidence: false,
  }, session)
  assert.equal(result.ok, false)
  assert.equal((result.problems as string[]).length, 1)
  assert.match(String((result.problems as string[])[0]), /not supported/)
})

test('an unsupported step is refused before anything runs', async () => {
  const session = new FakeSession()
  const result = await run({ objective: 'bad step', steps: [{ op: 'hover' }] }, session)
  assert.equal(result.ok, false)
  assert.match(String(result.error), /steps are not a supported flow/)
  assert.deepEqual(session.actions, [], 'nothing ran')
})

test('a check without a supported condition is reported, not dropped', async () => {
  const session = new FakeSession()
  const result = await run({
    objective: 'bad condition',
    checks: [{ description: 'colour', condition: { kind: 'style', target: { ref: 'e1' }, property: 'color', equals: 'red' } }],
    evidence: false,
  }, session)
  assert.equal(result.ok, false)
  assert.equal((result.problems as string[]).length, 1)
})
