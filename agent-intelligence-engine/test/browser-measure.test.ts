import assert from 'node:assert/strict'
import test from 'node:test'
import { conditionFromJson, measureSpecFromJson } from '../lib/browser/conditions.js'
import {
  collectDiagnostics,
  diagnosticCounts,
  evaluateMeasurement,
  evaluateMeasurements,
  measureDuration,
} from '../lib/browser/measure.js'
import { verifyCondition } from '../lib/browser/verify.js'
import type {
  BrowserDriver,
  Condition,
  Measurement,
  MeasureSpec,
  RunDiagnostics,
  Snapshot,
  Target,
} from '../lib/browser/index.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

function page(elements: Snapshot['elements'] = []): Snapshot {
  return { url: 'https://example.test/app', title: 'App', viewport, elements, dialogs: [] }
}

const element = (ref: string, name = ref) => ({
  ref,
  role: 'button',
  name,
  tag: 'button',
  bbox: { x: 10, y: 10, width: 320, height: 200 },
  visible: true,
  enabled: true,
  inViewport: true,
})

class MeasuredDriver implements BrowserDriver {
  handler: (spec: MeasureSpec) => Promise<Measurement>
  diagnosticsValue: RunDiagnostics = { console: [], pageErrors: [], failedRequests: [] }
  snapshotValue = page([element('e1'), element('e2')])

  constructor(handler: (spec: MeasureSpec) => Promise<Measurement>) {
    this.handler = handler
  }

  async snapshot(): Promise<Snapshot> {
    return this.snapshotValue
  }

  async click(_target: Target): Promise<void> {}

  async type(_target: Target, _text: string): Promise<void> {}

  async press(_key: string): Promise<void> {}

  async scroll(_target: { dy: number } | { target: Target }): Promise<void> {}

  async screenshot() {
    return { data: '', mediaType: 'image/png' as const, viewport, fullPage: false }
  }

  async measure(spec: MeasureSpec): Promise<Measurement> {
    return this.handler(spec)
  }

  diagnostics(): RunDiagnostics {
    return this.diagnosticsValue
  }
}

const measured = (values: Record<string, number | string | boolean | null>, ok = true, detail = 'measured'): Measurement =>
  ({ measure: 'geometry', ok, detail, values })

test('an attribute condition reads the ARIA state and says what it saw', async () => {
  const driver = new MeasuredDriver(async () => measured({ 'aria-busy': 'true' }, true, 'aria-busy=true'))
  const busy = conditionFromJson({ kind: 'attribute', target: { ref: 'e1' }, name: 'aria-busy', equals: 'true' })
  assert.ok(busy !== undefined)
  const held = await verifyCondition(driver, busy, { timeoutMs: 0 })
  assert.equal(held.ok, true)
  assert.match(held.detail, /aria-busy/)
  assert.equal(held.measurements?.[0]?.values['aria-busy'], 'true')

  const idle = conditionFromJson({ kind: 'attribute', target: { ref: 'e1' }, name: 'aria-busy', equals: 'false' })
  assert.ok(idle !== undefined)
  const failed = await verifyCondition(driver, idle, { timeoutMs: 0 })
  assert.equal(failed.ok, false)
  assert.match(failed.detail, /expected "false"/)

  const absent = conditionFromJson({ kind: 'attribute', target: { ref: 'e1' }, name: 'aria-busy', absent: true })
  assert.ok(absent !== undefined)
  driver.handler = async () => measured({ 'aria-busy': null })
  assert.equal((await verifyCondition(driver, absent, { timeoutMs: 0 })).ok, true)
})

test('a style condition compares a whitelisted computed property', async () => {
  const driver = new MeasuredDriver(async () => measured({ 'overflow-wrap': 'anywhere' }))
  const wrap = conditionFromJson({ kind: 'style', target: { ref: 'e1' }, property: 'overflow-wrap', equals: 'anywhere' })
  assert.ok(wrap !== undefined)
  assert.equal((await verifyCondition(driver, wrap, { timeoutMs: 0 })).ok, true)

  driver.handler = async () => measured({ 'overflow-wrap': 'break-word' })
  const wrong = await verifyCondition(driver, wrap, { timeoutMs: 0 })
  assert.equal(wrong.ok, false)
  assert.match(wrong.detail, /break-word/)
})

test('geometry compares a number with a tolerance and reports the number', async () => {
  const driver = new MeasuredDriver(async () => measured({ width: 319.6 }))
  const square = conditionFromJson({
    kind: 'geometry', target: { ref: 'e1' }, property: 'width', equals: 320, tolerance: 0.5,
  })
  assert.ok(square !== undefined)
  const held = await verifyCondition(driver, square, { timeoutMs: 0 })
  assert.equal(held.ok, true)
  assert.equal(held.measurements?.[0]?.values.width, 319.6)

  driver.handler = async () => measured({ width: 322 })
  const off = await verifyCondition(driver, square, { timeoutMs: 0 })
  assert.equal(off.ok, false)
  assert.match(off.detail, /322.*expected 320.*0.5/)
})

test('pairwise equality across a selector set uses the measured delta', async () => {
  const driver = new MeasuredDriver(async () => ({
    measure: 'equal',
    ok: false,
    detail: 'height across 3 elements: delta 12 px (max 0.5 px)',
    values: { maxDelta: 12, tolerance: 0.5, count: 3 },
  }))
  const equal = conditionFromJson({
    kind: 'equal',
    targets: [{ ref: 'e1' }, { ref: 'e2' }, { name: 'third' }],
    property: 'height',
    tolerance: 0.5,
  })
  assert.ok(equal !== undefined)
  const result = await verifyCondition(driver, equal, { timeoutMs: 0 })
  assert.equal(result.ok, false)
  assert.match(result.detail, /delta 12 px/)
  assert.equal(result.measurements?.[0]?.values.maxDelta, 12)
})

test('a square check compares height with width of one element', async () => {
  const driver = new MeasuredDriver(async () => ({
    measure: 'square',
    ok: false,
    detail: 'height 48 vs width 44 (delta 4 px, max 0.5 px)',
    values: { width: 44, height: 48, delta: 4, tolerance: 0.5 },
  }))
  const square = conditionFromJson({ kind: 'square', target: { ref: 'e1' }, tolerance: 0.5 })
  assert.ok(square !== undefined)
  const result = await verifyCondition(driver, square, { timeoutMs: 0 })
  assert.equal(result.ok, false)
  assert.match(result.detail, /delta 4 px/)
  assert.equal(result.measurements?.[0]?.values.delta, 4)
  const spec = measureSpecFromJson({ measure: 'square', target: { ref: 'e1' }, tolerance: 0.5 })
  assert.ok(spec !== undefined)
  assert.equal(spec.measure, 'square')
})

test('scroll overflow compares scrollWidth with clientWidth', async () => {
  const driver = new MeasuredDriver(async () => ({
    measure: 'scroll',
    ok: false,
    detail: 'scrollWidth 400 vs clientWidth 320 (delta 80 px)',
    values: { scrollWidth: 400, clientWidth: 320, deltaX: 80, deltaY: 0 },
  }))
  const scroll = conditionFromJson({ kind: 'scroll', axis: 'x', max: 0.5 })
  assert.ok(scroll !== undefined)
  const over = await verifyCondition(driver, scroll, { timeoutMs: 0 })
  assert.equal(over.ok, false)
  assert.match(over.detail, /overflow is 80 px \(max 0.5 px\)/)

  const permitted = conditionFromJson({ kind: 'scroll', axis: 'x', max: 100 })
  assert.ok(permitted !== undefined)
  assert.equal((await verifyCondition(driver, permitted, { timeoutMs: 0 })).ok, true)
})

test('a measure condition requires every declared measurement to hold', async () => {
  const driver = new MeasuredDriver(async spec => ({
    measure: spec.measure,
    ok: spec.measure === 'geometry',
    detail: spec.measure === 'geometry' ? 'width is 320 px' : 'wrap differs',
    values: spec.measure === 'geometry' ? { width: 320 } : { 'overflow-wrap': 'anywhere' },
  }))
  const condition = conditionFromJson({
    kind: 'measure',
    specs: [
      { measure: 'geometry', target: { ref: 'e1' }, of: 'width' },
      { measure: 'style', target: { ref: 'e1' }, properties: ['overflow-wrap'] },
    ],
  })
  assert.ok(condition !== undefined)
  const result = await verifyCondition(driver, condition, { timeoutMs: 0 })
  assert.equal(result.ok, false)
  assert.match(result.detail, /style: wrap differs/)
  assert.equal(result.measurements?.length, 2)
})

test('a console condition reports errors and failed requests, and can allow some', async () => {
  const driver = new MeasuredDriver(async () => measured({}, true))
  driver.diagnosticsValue = {
    console: [
      { level: 'error', text: 'Uncaught TypeError: x is not a function', at: 1 },
      { level: 'log', text: 'ready', at: 2 },
    ],
    pageErrors: [],
    failedRequests: [{ url: 'https://api.test/health', method: 'GET', failure: 'net::ERR_ABORTED', at: 3 }],
  }
  const dirty = conditionFromJson({ kind: 'console', errors: true, failedRequests: true })
  assert.ok(dirty !== undefined)
  const failed = await verifyCondition(driver, dirty, { timeoutMs: 0 })
  assert.equal(failed.ok, false)
  assert.match(failed.detail, /1 console error/)
  assert.match(failed.detail, /1 failed request/)
  assert.equal(failed.measurements?.[0]?.values['console-errors'], 1)

  const allowed = conditionFromJson({
    kind: 'console', errors: true, failedRequests: true, allow: ['api.test/health', 'TypeError'],
  })
  assert.ok(allowed !== undefined)
  assert.equal((await verifyCondition(driver, allowed, { timeoutMs: 0 })).ok, true)

  const counts = diagnosticCounts(await collectDiagnostics(driver))
  assert.deepEqual(counts, { consoleErrors: 1, pageErrors: 0, failedRequests: 1 })
})

test('a duration reports the milliseconds even when the bound is hit', async () => {
  let elapsed = 0
  const clock = () => elapsed
  const sleep = async (ms: number) => { elapsed += ms }
  const condition: Condition = { kind: 'attribute', target: { ref: 'e1' }, name: 'aria-busy', equals: 'true' }
  const answers = [true, true, true, false]
  let index = 0
  const check = async () => ({ ok: answers[Math.min(index++, answers.length - 1)] ?? false, detail: 'busy' })

  const cleared = await measureDuration(condition, 'clears', { timeoutMs: 1_000, check, clock, sleep, pollMs: 100 })
  assert.equal(cleared.ok, true)
  assert.equal(cleared.values.elapsedMs, 300)
  assert.equal(cleared.values.heldMs, 300)
  assert.match(cleared.detail, /stayed 0\.30 s/)

  elapsed = 0
  index = 0
  const stuck = await measureDuration(condition, 'clears', { timeoutMs: 45_290, check: async () => ({ ok: true, detail: 'busy' }), clock, sleep, pollMs: 100 })
  assert.equal(stuck.ok, false)
  assert.equal(typeof stuck.values.elapsedMs, 'number')
  assert.equal(stuck.values.elapsedMs, 45_290)
  assert.match(stuck.detail, /stayed/)
  assert.equal(Number.isInteger(stuck.values.elapsedMs), true)
})

test('a duration measurement is returned through evaluateMeasurement with a fake clock', async () => {
  let elapsed = 0
  const driver = new MeasuredDriver(async () => measured({}))
  const spec: MeasureSpec = {
    measure: 'duration',
    condition: { kind: 'text', contains: 'receipt' },
    until: 'holds',
    timeoutMs: 400,
  }
  const answers = [false, false, true]
  let index = 0
  const result = await evaluateMeasurement(driver, spec, {
    check: async () => ({ ok: answers[Math.min(index++, answers.length - 1)] ?? false, detail: 'text' }),
    clock: () => elapsed,
    sleep: async (ms: number) => { elapsed += ms },
    pollMs: 100,
  })
  assert.equal(result.ok, true)
  assert.equal(result.values.elapsedMs, 200)
  assert.match(result.detail, /took 0\.20 s/)
})

test('several measurements keep their order and each number', async () => {
  const driver = new MeasuredDriver(async spec => measured(
    spec.measure === 'geometry' ? { width: 320 } : { deltaX: 0 },
  ))
  const results = await evaluateMeasurements(driver, [
    { measure: 'geometry', target: { ref: 'e1' }, of: 'width' },
    { measure: 'scroll' },
    { measure: 'count', of: 'elements' },
  ])
  assert.equal(results.length, 3)
  assert.equal(results[0]?.values.width, 320)
  assert.equal(results[2]?.values.elements, 2)
})

test('the parsers refuse anything the whitelists do not name', () => {
  assert.equal(conditionFromJson({ kind: 'style', target: { ref: 'e1' }, property: 'color', equals: 'red' }), undefined)
  assert.equal(conditionFromJson({ kind: 'attribute', target: { ref: 'e1' }, name: 'aria-live', equals: 'polite' }), undefined)
  assert.equal(conditionFromJson({ kind: 'equal', targets: [], property: 'width', tolerance: 0.5 }), undefined)
  assert.equal(conditionFromJson({ kind: 'equal', targets: [{ ref: 'e1' }], property: 'depth' }), undefined)
  assert.equal(conditionFromJson({ kind: 'geometry', target: { ref: 'e1' }, property: 'width' }), undefined)
  assert.equal(conditionFromJson({ kind: 'measure', specs: [] }), undefined)
  assert.equal(measureSpecFromJson({ measure: 'style', target: { ref: 'e1' }, properties: ['color'] }), undefined)
  assert.equal(measureSpecFromJson({ measure: 'duration', condition: { kind: 'text', contains: 'x' } }), undefined)
  assert.equal(measureSpecFromJson({ measure: 'count', of: 'colors' }), undefined)
})
