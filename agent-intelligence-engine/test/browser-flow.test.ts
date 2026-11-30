import assert from 'node:assert/strict'
import test from 'node:test'
import { flowFromJson, flowStepFromJson, runFlow } from '../lib/browser/flow.js'
import type { FlowStep } from '../lib/browser/flow.js'
import type {
  BrowserDriver,
  Measurement,
  MeasureSpec,
  RunDiagnostics,
  Snapshot,
  Target,
} from '../lib/browser/index.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

function page(): Snapshot {
  return {
    url: 'https://example.test/app',
    title: 'App',
    viewport,
    dialogs: [],
    elements: [{
      ref: 'e1',
      role: 'button',
      name: 'Pay',
      tag: 'button',
      bbox: { x: 10, y: 10, width: 320, height: 200 },
      visible: true,
      enabled: true,
      inViewport: true,
    }],
  }
}

class FlowDriver implements BrowserDriver {
  log: string[] = []
  shots = 0
  size = { width: 1280, height: 900 }
  bodyText = 'receipt printed'
  diagnosticsValue: RunDiagnostics = {
    console: [{ level: 'error', text: 'TypeError: slow', at: 1 }],
    pageErrors: [],
    failedRequests: [{ url: 'https://api.test/slow', method: 'POST', failure: 'net::ERR_TIMED_OUT', at: 2 }],
  }
  measureResult: (spec: MeasureSpec) => Measurement = spec => ({
    measure: spec.measure,
    ok: true,
    detail: 'width is 320 px',
    values: { width: 320 },
  })

  async goto(url: string): Promise<void> {
    this.log.push(`goto:${url}`)
  }

  async snapshot(): Promise<Snapshot> {
    return page()
  }

  async click(target: Target): Promise<void> {
    this.log.push(`click:${target.ref ?? target.name ?? '?'}`)
  }

  async type(target: Target, text: string, submit?: boolean): Promise<void> {
    this.log.push(`type:${target.ref ?? target.name ?? '?'}:${text}${submit === true ? ':submit' : ''}`)
  }

  async press(key: string): Promise<void> {
    this.log.push(`press:${key}`)
  }

  async scroll(target: { dy: number } | { target: Target }): Promise<void> {
    this.log.push('dy' in target ? `scroll:${target.dy}` : `scroll:${target.target.ref ?? target.target.name ?? '?'}`)
  }

  async screenshot(options?: { fullPage?: boolean }) {
    this.shots += 1
    return { data: `shot-${this.shots}`, mediaType: 'image/png' as const, viewport, fullPage: options?.fullPage === true }
  }

  async evaluateText(): Promise<string> {
    return this.bodyText
  }

  async measure(spec: MeasureSpec): Promise<Measurement> {
    return this.measureResult(spec)
  }

  diagnostics(): RunDiagnostics {
    return this.diagnosticsValue
  }

  async setViewport(size: { width: number; height: number }): Promise<void> {
    this.size = size
    this.log.push(`viewport:${size.width}x${size.height}`)
  }
}

const steps = (value: unknown): FlowStep[] => {
  const parsed = flowFromJson(value)
  assert.ok(parsed !== undefined, 'the steps parse')
  return parsed
}

test('a flow runs its steps in order in one call', async () => {
  const driver = new FlowDriver()
  const report = await runFlow(driver, steps([
    { op: 'open', url: 'https://example.test/app' },
    { op: 'act', action: 'click', target: { ref: 'e1' } },
    { op: 'act', action: 'type', target: { ref: 'e1' }, text: 'hello', submit: true },
    { op: 'act', action: 'press', key: 'Escape' },
    { op: 'act', action: 'scroll', dy: 400 },
    { op: 'viewport', width: 1920, height: 1080 },
    { op: 'wait', condition: { kind: 'text', contains: 'receipt' }, timeoutMs: 500 },
    {
      op: 'assert',
      condition: { kind: 'element', target: { ref: 'e1' }, state: 'visible' },
      measurements: [{ measure: 'geometry', target: { ref: 'e1' }, of: 'width' }],
      timeoutMs: 500,
    },
    { op: 'shot', fullPage: true },
  ]))

  assert.equal(report.ok, true)
  assert.deepEqual(driver.log, [
    'goto:https://example.test/app',
    'click:e1',
    'type:e1:hello:submit',
    'press:Escape',
    'scroll:400',
    'viewport:1920x1080',
  ])
  assert.deepEqual(report.steps.map(step => step.op), [
    'open', 'act', 'act', 'act', 'act', 'viewport', 'wait', 'assert', 'shot',
  ])
  const assertStep = report.steps[7]
  assert.equal(assertStep?.ok, true)
  assert.equal(assertStep?.measurements?.[0]?.values.width, 320)
  const shotStep = report.steps[8]
  assert.equal(shotStep?.screenshot?.fullPage, true)
  assert.equal(shotStep?.screenshot?.data, 'shot-1')
  for (const step of report.steps) assert.equal(typeof step.durationMs, 'number')
})

test('screenshots are captured only where a step asks for one', async () => {
  const driver = new FlowDriver()
  const report = await runFlow(driver, steps([
    { op: 'open', url: 'https://example.test/app' },
    { op: 'wait', condition: { kind: 'text', contains: 'receipt' }, timeoutMs: 100 },
    { op: 'assert', condition: { kind: 'url', contains: '/app' } },
    { op: 'shot' },
  ]))
  assert.equal(report.ok, true)
  assert.equal(driver.shots, 1)
  assert.equal(report.steps.filter(step => step.screenshot !== undefined).length, 1)
  assert.equal(report.steps[3]?.screenshot?.fullPage, false)
})

test('the first failure stops the run and the rest is reported as skipped', async () => {
  const driver = new FlowDriver()
  driver.bodyText = 'nothing here'
  const report = await runFlow(driver, steps([
    { op: 'open', url: 'https://example.test/app' },
    { op: 'wait', condition: { kind: 'text', contains: 'receipt' }, timeoutMs: 50 },
    { op: 'act', action: 'click', target: { ref: 'e1' } },
    { op: 'shot' },
  ]), { pollMs: 10 })
  assert.equal(report.ok, false)
  assert.equal(report.steps[1]?.ok, false)
  assert.equal(report.steps[2]?.skipped, true)
  assert.equal(report.steps[2]?.detail, 'skipped after an earlier failure')
  assert.equal(driver.shots, 0, 'a skipped screenshot is not captured')
  // A failing flow still reports what the page said while it ran.
  assert.equal(report.diagnostics.console.length, 1)
  assert.equal(report.diagnostics.failedRequests.length, 1)
})

test('an assert keeps its numbers even when the condition fails', async () => {
  const driver = new FlowDriver()
  driver.measureResult = spec => ({
    measure: spec.measure,
    ok: false,
    detail: 'width is 100 px, expected 320 px',
    values: { width: 100 },
  })
  const report = await runFlow(driver, steps([
    {
      op: 'assert',
      condition: { kind: 'url', contains: '/app' },
      measurements: [
        { measure: 'geometry', target: { ref: 'e1' }, of: 'width' },
        { measure: 'count', of: 'elements' },
      ],
    },
  ]), { continueOnFailure: true })
  assert.equal(report.ok, false)
  const first = report.steps[0]
  assert.equal(first?.measurements?.length, 2)
  assert.equal(first?.measurements?.[0]?.values.width, 100)
  assert.match(String(first?.detail), /geometry: width is 100 px/)
})

test('a host without a measurement or viewport reports the step it cannot run', async () => {
  const bare: BrowserDriver = {
    goto: async () => {},
    snapshot: async () => page(),
    click: async () => {},
    type: async () => {},
    press: async () => {},
    scroll: async () => {},
    screenshot: async () => ({ data: '', mediaType: 'image/png' as const, viewport, fullPage: false }),
  }
  const report = await runFlow(bare, steps([
    { op: 'viewport', width: 800, height: 600 },
    { op: 'shot' },
  ]))
  assert.equal(report.ok, false)
  assert.match(String(report.steps[0]?.detail), /cannot resize the viewport/)
  assert.equal(report.steps[1]?.skipped, true)

})

test('unsupported steps and fields are refused at parse time', () => {
  assert.equal(flowStepFromJson({ op: 'hover' }), undefined)
  assert.equal(flowStepFromJson({ op: 'open' }), undefined)
  assert.equal(flowStepFromJson({ op: 'act', action: 'click' }), undefined)
  assert.equal(flowStepFromJson({ op: 'act', action: 'type', target: { ref: 'e1' } }), undefined)
  assert.equal(flowStepFromJson({ op: 'act', action: 'press' }), undefined)
  assert.equal(flowStepFromJson({ op: 'act', action: 'scroll' }), undefined)
  assert.equal(flowStepFromJson({ op: 'wait', condition: { kind: 'url' } }), undefined)
  assert.equal(flowStepFromJson({ op: 'viewport', width: -5, height: 600 }), undefined)
  assert.equal(flowStepFromJson({
    op: 'assert',
    condition: { kind: 'url', contains: '/app' },
    measurements: [{ measure: 'style', target: { ref: 'e1' }, properties: ['color'] }],
  }), undefined, 'an unsupported measurement fails the whole assert')
  assert.equal(flowFromJson([]), undefined)
  const parsed = flowStepFromJson({ op: 'shot', fullPage: true })
  assert.deepEqual(parsed, { op: 'shot', fullPage: true })
})
