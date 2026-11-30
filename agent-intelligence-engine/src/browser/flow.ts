import { conditionFromJson, measureSpecFromJson, targetFromJson } from './conditions.ts'
import { collectDiagnostics, evaluateMeasurements } from './measure.ts'
import type { MeasureContext } from './measure.ts'
import { checkCondition, verifyCondition } from './verify.ts'
import type {
  BrowserDriver,
  Condition,
  Measurement,
  MeasureSpec,
  RunDiagnostics,
  Screenshot,
  Target,
} from './types.ts'

export type FlowAction = 'click' | 'type' | 'press' | 'scroll'

export type FlowStep =
  | { op: 'open'; url: string }
  | {
    op: 'act'
    action: FlowAction
    target?: Target
    text?: string
    key?: string
    submit?: boolean
    dy?: number
  }
  | { op: 'wait'; condition: Condition; timeoutMs?: number }
  | { op: 'assert'; condition: Condition; measurements?: MeasureSpec[]; timeoutMs?: number }
  | { op: 'shot'; fullPage?: boolean }
  | { op: 'viewport'; width: number; height: number }

export interface FlowStepResult {
  index: number
  op: FlowStep['op']
  ok: boolean
  detail: string
  durationMs: number
  skipped?: true
  measurements?: Measurement[]
  screenshot?: Screenshot
}

export interface FlowReport {
  ok: boolean
  durationMs: number
  steps: FlowStepResult[]
  diagnostics: RunDiagnostics
}

export interface RunFlowOptions {
  /** Milliseconds since the epoch; tests inject a fake clock. */
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  /** Default bound for wait/assert when a step does not name one. */
  timeoutMs?: number
  /** Keep going after a failing step instead of skipping the rest. */
  continueOnFailure?: boolean
}

const MAX_TIMEOUT_MS = 30_000

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * A flow step is parsed from data only: every action, target, condition and measurement
 * comes from the same declarations the plain checks use, so a flow never carries script.
 */
export function flowStepFromJson(value: unknown): FlowStep | undefined {
  const step = record(value)
  if (step === undefined) return undefined
  const op = text(step.op)
  if (op === 'open') {
    const url = text(step.url)
    return url === undefined ? undefined : { op: 'open', url }
  }
  if (op === 'act') {
    const action = text(step.action)
    if (action !== 'click' && action !== 'type' && action !== 'press' && action !== 'scroll') return undefined
    const target = record(step.target) === undefined ? undefined : targetFromJson(step.target)
    if (target !== undefined && Object.keys(target).length === 0) return undefined
    const textValue = text(step.text)
    const key = text(step.key)
    const dy = finite(step.dy)
    if (action === 'type' && (target === undefined || textValue === undefined)) return undefined
    if (action === 'press' && key === undefined) return undefined
    if (action === 'click' && target === undefined) return undefined
    if (action === 'scroll' && dy === undefined && target === undefined) return undefined
    return {
      op: 'act',
      action,
      ...(target === undefined ? {} : { target }),
      ...(textValue === undefined ? {} : { text: textValue }),
      ...(key === undefined ? {} : { key }),
      ...(step.submit === true ? { submit: true } : {}),
      ...(dy === undefined ? {} : { dy }),
    }
  }
  if (op === 'wait' || op === 'assert') {
    const condition = conditionFromJson(step.condition)
    if (condition === undefined) return undefined
    const timeoutMs = finite(step.timeoutMs)
    if (op === 'wait') {
      return { op: 'wait', condition, ...(timeoutMs === undefined ? {} : { timeoutMs }) }
    }
    const declared = Array.isArray(step.measurements) ? step.measurements : []
    const measurements = declared.flatMap(entry => {
      const spec = measureSpecFromJson(entry)
      return spec === undefined ? [] : [spec]
    })
    if (declared.length > 0 && measurements.length !== declared.length) return undefined
    return {
      op: 'assert',
      condition,
      ...(measurements.length === 0 ? {} : { measurements }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }
  }
  if (op === 'shot') return { op: 'shot', ...(step.fullPage === true ? { fullPage: true } : {}) }
  if (op === 'viewport') {
    const width = finite(step.width)
    const height = finite(step.height)
    return width === undefined || height === undefined || width <= 0 || height <= 0
      ? undefined
      : { op: 'viewport', width: Math.round(width), height: Math.round(height) }
  }
  return undefined
}

/** Parse a list of steps; an unparseable step fails the whole flow rather than half-running. */
export function flowFromJson(value: unknown): FlowStep[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > 40) return undefined
  const steps = value.map(flowStepFromJson)
  return steps.some(step => step === undefined) ? undefined : steps as FlowStep[]
}

function describeStep(step: FlowStep): string {
  if (step.op === 'open') return `open ${step.url}`
  if (step.op === 'act') {
    const what = step.target?.name ?? step.target?.text ?? step.target?.ref ?? (step.target?.role ?? '')
    if (step.action === 'press') return `press ${step.key ?? 'a key'}`
    if (step.action === 'scroll') return step.dy === undefined ? `scroll to ${what}` : `scroll ${step.dy}px`
    return `${step.action} ${what === '' ? 'an element' : what}`.trim()
  }
  if (step.op === 'wait') return `wait for ${step.condition.kind}`
  if (step.op === 'assert') {
    const measured = step.measurements === undefined ? '' : ` with ${step.measurements.length} measurement(s)`
    return `assert ${step.condition.kind}${measured}`
  }
  if (step.op === 'shot') return 'screenshot'
  return `viewport ${step.width}x${step.height}`
}

async function runStep(
  driver: BrowserDriver,
  step: FlowStep,
  timeoutMs: number,
  context: MeasureContext,
): Promise<{ ok: boolean; detail: string; measurements?: Measurement[]; screenshot?: Screenshot }> {
  if (step.op === 'open') {
    if (driver.goto === undefined) return { ok: false, detail: 'this driver cannot navigate' }
    await driver.goto(step.url)
    return { ok: true, detail: `opened ${step.url}` }
  }
  if (step.op === 'viewport') {
    if (driver.setViewport === undefined) return { ok: false, detail: 'this driver cannot resize the viewport' }
    await driver.setViewport({ width: step.width, height: step.height })
    return { ok: true, detail: `viewport is ${step.width}x${step.height}` }
  }
  if (step.op === 'shot') {
    const screenshot = await driver.screenshot(step.fullPage === true ? { fullPage: true } : {})
    return { ok: true, detail: 'screenshot captured', screenshot }
  }
  if (step.op === 'act') {
    if (step.action === 'press') {
      await driver.press(step.key ?? 'Enter')
      return { ok: true, detail: `pressed ${step.key ?? 'Enter'}` }
    }
    if (step.action === 'scroll') {
      if (step.dy !== undefined) {
        await driver.scroll({ dy: step.dy })
        return { ok: true, detail: `scrolled ${step.dy}px` }
      }
      await driver.scroll({ target: step.target as Target })
      return { ok: true, detail: 'scrolled the element into view' }
    }
    if (step.action === 'type') {
      await driver.type(step.target as Target, step.text ?? '', step.submit === true)
      return { ok: true, detail: `typed into the element` }
    }
    await driver.click(step.target as Target)
    return { ok: true, detail: 'clicked' }
  }
  const verified = await verifyCondition(driver, step.condition, {
    timeoutMs: Math.min(MAX_TIMEOUT_MS, step.timeoutMs ?? timeoutMs),
    ...(context.pollMs === undefined ? {} : { pollMs: context.pollMs }),
    ...(context.sleep === undefined ? {} : { sleep: context.sleep }),
  })
  if (step.op === 'wait') {
    return { ok: verified.ok, detail: verified.detail }
  }
  if (step.measurements === undefined || step.measurements.length === 0) {
    return { ok: verified.ok, detail: verified.detail }
  }
  // An assert reports its numbers even when the condition failed: the numbers are the
  // evidence, and losing them because a boolean was false would hide the defect.
  const measurements = await evaluateMeasurements(driver, step.measurements, context)
  const failed = measurements.filter(entry => !entry.ok)
  return {
    ok: verified.ok && failed.length === 0,
    detail: failed.length === 0
      ? verified.detail
      : `${verified.detail}; ${failed.map(entry => `${entry.measure}: ${entry.detail}`).join('; ')}`,
    measurements,
  }
}

/**
 * Run a declared flow in one call: open, act, wait, assert, screenshot, viewport.
 *
 * The steps run in order in the one session, so a QA script is a single tool call instead
 * of a conversation. The first failure stops the run by default — after a broken step the
 * rest would report on a page that never got there — and the report keeps the console and
 * failed requests the page produced while it ran.
 */
export async function runFlow(driver: BrowserDriver, steps: readonly FlowStep[], options: RunFlowOptions = {}): Promise<FlowReport> {
  const clock = options.clock ?? Date.now
  const timeoutMs = options.timeoutMs ?? 5_000
  const context: MeasureContext = {
    check: condition => checkCondition(driver, condition),
    clock,
    ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
  }
  const started = clock()
  const results: FlowStepResult[] = []
  let failed = false
  for (const [index, step] of steps.entries()) {
    if (failed && options.continueOnFailure !== true) {
      results.push({ index, op: step.op, ok: false, skipped: true, detail: 'skipped after an earlier failure', durationMs: 0 })
      continue
    }
    const stepStarted = clock()
    try {
      const outcome = await runStep(driver, step, timeoutMs, context)
      const result: FlowStepResult = {
        index,
        op: step.op,
        ok: outcome.ok,
        detail: outcome.detail,
        durationMs: Math.max(0, clock() - stepStarted),
        ...(outcome.measurements === undefined ? {} : { measurements: outcome.measurements }),
        ...(outcome.screenshot === undefined ? {} : { screenshot: outcome.screenshot }),
      }
      results.push(result)
      if (!outcome.ok) failed = true
    } catch (error) {
      results.push({
        index,
        op: step.op,
        ok: false,
        detail: `${describeStep(step)} failed: ${error instanceof Error ? error.message : String(error)}`,
        durationMs: Math.max(0, clock() - stepStarted),
      })
      failed = true
    }
  }
  const diagnostics = await collectDiagnostics(driver)
  return {
    ok: results.every(result => result.ok),
    durationMs: Math.max(0, clock() - started),
    steps: results,
    diagnostics,
  }
}
