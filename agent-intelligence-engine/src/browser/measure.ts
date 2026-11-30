import { ATTRIBUTE_NAMES, COMPUTED_STYLE_PROPERTIES } from './types.ts'
import type {
  BrowserDriver,
  Condition,
  Measurement,
  MeasureSpec,
  RunDiagnostics,
} from './types.ts'

/** The whitelists as lookup sets, so a parsed spec can be checked before it runs. */
export const STYLE_PROPERTY_SET: ReadonlySet<string> = new Set(COMPUTED_STYLE_PROPERTIES)
export const ATTRIBUTE_NAME_SET: ReadonlySet<string> = new Set(ATTRIBUTE_NAMES)

/** What a measurement needs from its host besides the driver: a clock, and a check. */
export interface MeasureContext {
  /** One immediate evaluation of a condition, for duration measurements. */
  check?: (condition: Condition) => Promise<{ ok: boolean; detail: string }>
  /** Milliseconds since the epoch; tests inject a fake clock. */
  clock?: () => number
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
}

const defaultSleep = async (ms: number): Promise<void> => { await new Promise(resolve => setTimeout(resolve, ms)) }

const emptyDiagnostics = (): RunDiagnostics => ({ console: [], pageErrors: [], failedRequests: [] })

/** What the page reported during the run; an empty list when the host cannot say. */
export async function collectDiagnostics(driver: BrowserDriver): Promise<RunDiagnostics> {
  if (driver.diagnostics === undefined) return emptyDiagnostics()
  try {
    const seen = await driver.diagnostics()
    return {
      console: Array.isArray(seen?.console) ? seen.console : [],
      pageErrors: Array.isArray(seen?.pageErrors) ? seen.pageErrors : [],
      failedRequests: Array.isArray(seen?.failedRequests) ? seen.failedRequests : [],
    }
  } catch {
    return emptyDiagnostics()
  }
}

/** The console and network counts a check reports; an error level is only 'error'. */
export function diagnosticCounts(diagnostics: RunDiagnostics): {
  consoleErrors: number
  pageErrors: number
  failedRequests: number
} {
  const isError = (level: string): boolean => /^(error|assert)$/i.test(level)
  return {
    consoleErrors: diagnostics.console.filter(entry => isError(entry.level)).length,
    pageErrors: diagnostics.pageErrors.length,
    failedRequests: diagnostics.failedRequests.length,
  }
}

const notSupported = (spec: MeasureSpec): Measurement => ({
  measure: spec.measure,
  ok: false,
  detail: 'this driver cannot measure the page; no numbers were read',
  values: {},
})

function durationDescription(elapsedMs: number, timeoutMs: number, ok: boolean, until: 'holds' | 'clears'): string {
  const seconds = (elapsedMs / 1000).toFixed(2)
  const bound = until === 'clears' ? 'stayed' : 'took'
  if (ok) return `${bound} ${seconds} s (max ${(timeoutMs / 1000).toFixed(2)} s)`
  return `${bound} at least ${seconds} s and did not ${until === 'clears' ? 'clear' : 'hold'} within the ${(timeoutMs / 1000).toFixed(2)} s bound`
}

/**
 * How long a condition holds, or how long it takes to hold.
 *
 * The elapsed milliseconds are reported even when the bound is hit: "aria-busy stayed
 * true for 45.29 s" is the defect, and a boolean alone loses the number that says so.
 */
export async function measureDuration(
  condition: Condition,
  until: 'holds' | 'clears',
  options: { timeoutMs: number; check?: MeasureContext['check']; clock?: MeasureContext['clock']; sleep?: MeasureContext['sleep']; pollMs?: number },
): Promise<Measurement> {
  const timeoutMs = Math.max(0, Math.round(options.timeoutMs))
  const timeout = Number.isFinite(timeoutMs) ? timeoutMs : 0
  const clock = options.clock ?? Date.now
  const sleep = options.sleep ?? defaultSleep
  const pollMs = Math.max(1, options.pollMs ?? 100)
  const check = options.check
  const values = (elapsedMs: number, reached: boolean): Record<string, number | string | boolean | null> => ({
    elapsedMs: Math.round(elapsedMs),
    timeoutMs: timeout,
    reached,
    ...(until === 'clears' ? { heldMs: Math.round(elapsedMs) } : {}),
  })
  if (check === undefined) {
    return { measure: 'duration', ok: false, detail: 'this host cannot evaluate a condition', values: { elapsedMs: 0, timeoutMs: timeout } }
  }
  const start = clock()
  let observed = false
  for (;;) {
    let ok = false
    try {
      ok = (await check(condition)).ok
    } catch {
      ok = false
    }
    observed = until === 'holds' ? ok : !ok
    const elapsed = Math.max(0, clock() - start)
    if (observed) {
      return { measure: 'duration', ok: true, detail: durationDescription(elapsed, timeout, true, until), values: values(elapsed, true) }
    }
    if (elapsed >= timeout) {
      return { measure: 'duration', ok: false, detail: durationDescription(elapsed, timeout, false, until), values: values(elapsed, false) }
    }
    await sleep(Math.min(pollMs, Math.max(0, timeout - elapsed)))
  }
}

/** Evaluate one declared measurement into numbers. */
export async function evaluateMeasurement(
  driver: BrowserDriver,
  spec: MeasureSpec,
  context: MeasureContext = {},
): Promise<Measurement> {
  if (spec.measure === 'duration') {
    return measureDuration(spec.condition, spec.until ?? 'holds', {
      timeoutMs: spec.timeoutMs,
      ...(context.check === undefined ? {} : { check: context.check }),
      ...(context.clock === undefined ? {} : { clock: context.clock }),
      ...(context.sleep === undefined ? {} : { sleep: context.sleep }),
      ...(context.pollMs === undefined ? {} : { pollMs: context.pollMs }),
    })
  }
  if (spec.measure === 'count') {
    if (spec.of === 'console-errors' || spec.of === 'page-errors' || spec.of === 'failed-requests') {
      const counts = diagnosticCounts(await collectDiagnostics(driver))
      const value = spec.of === 'console-errors'
        ? counts.consoleErrors
        : spec.of === 'page-errors' ? counts.pageErrors : counts.failedRequests
      return { measure: 'count', ok: value === 0, detail: `${spec.of}: ${value}`, values: { [spec.of]: value } }
    }
    try {
      const snapshot = await driver.snapshot()
      const value = spec.of === 'elements' ? snapshot.elements.length : snapshot.dialogs.length
      return { measure: 'count', ok: true, detail: `${spec.of}: ${value}`, values: { [spec.of]: value } }
    } catch (error) {
      return { measure: 'count', ok: false, detail: `could not snapshot the page: ${describe(error)}`, values: {} }
    }
  }
  if (driver.measure === undefined) return notSupported(spec)
  try {
    const measured = await driver.measure(spec)
    if (measured === null || typeof measured !== 'object') return notSupported(spec)
    return {
      measure: typeof measured.measure === 'string' ? measured.measure : spec.measure,
      ok: measured.ok === true,
      detail: typeof measured.detail === 'string' ? measured.detail : '',
      ...(typeof measured.label === 'string' ? { label: measured.label } : {}),
      values: measured.values ?? {},
    }
  } catch (error) {
    return { measure: spec.measure, ok: false, detail: `the measurement failed: ${describe(error)}`, values: {} }
  }
}

/** Evaluate a list of declared measurements, in order. */
export async function evaluateMeasurements(
  driver: BrowserDriver,
  specs: readonly MeasureSpec[],
  context: MeasureContext = {},
): Promise<Measurement[]> {
  const out: Measurement[] = []
  for (const spec of specs) out.push(await evaluateMeasurement(driver, spec, context))
  return out
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
