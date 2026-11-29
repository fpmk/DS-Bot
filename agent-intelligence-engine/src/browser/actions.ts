import { accessibleSummary, resolveTarget } from './resolve.ts'
import type { Resolution } from './resolve.ts'
import { verifyCondition } from './verify.ts'
import type { BrowserDriver, Condition, Snapshot, Target } from './types.ts'

export type ActionFailureClass = 'not-found' | 'ambiguous' | 'obstructed' | 'action' | 'verification'

export interface ActionRequest {
  action: 'click' | 'type' | 'press' | 'scroll'
  target?: Target
  text?: string
  submit?: boolean
  key?: string
  dy?: number
}

export interface ActionOptions {
  verify?: Condition
  timeoutMs?: number
  /** Extra attempts after the first; a repeat always re-observes first. */
  retries?: number
  sleep?: (ms: number) => Promise<void>
}

export interface ActionResult {
  ok: boolean
  attempts: number
  resolution?: Resolution
  evidence: { url?: string; summary?: string; detail: string }
  failure?: { class: ActionFailureClass; message: string }
}

function isPoint(target: Target | undefined): boolean {
  return target !== undefined && target.x !== undefined && target.y !== undefined
    && target.ref === undefined && target.role === undefined && target.name === undefined && target.text === undefined
}

function failureOf(resolution: Resolution): ActionFailureClass {
  if (resolution.candidates.length > 1) return 'ambiguous'
  return 'not-found'
}

function evidenceOf(snapshot: Snapshot, detail: string): ActionResult['evidence'] {
  return { url: snapshot.url, summary: accessibleSummary(snapshot), detail }
}

/**
 * Perform one browser action with DOM-first targeting, scroll-into-view, an obstruction
 * check, post-action verification and a single re-observed retry. A failed click is never
 * repeated blindly: the retry takes a new snapshot and resolves the element again.
 */
export async function performAction(driver: BrowserDriver, request: ActionRequest, options: ActionOptions = {}): Promise<ActionResult> {
  const maxAttempts = 1 + Math.max(0, options.retries ?? 1)
  const sleep = options.sleep ?? driver.sleep ?? (async (ms: number) => { await new Promise(resolve => setTimeout(resolve, ms)) })
  let lastFailure: ActionFailureClass = 'action'
  let lastDetail = ''

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let snapshot: Snapshot
    try {
      snapshot = await driver.snapshot()
    } catch (error) {
      return {
        ok: false,
        attempts: attempt,
        evidence: { detail: `could not observe the page: ${error instanceof Error ? error.message : String(error)}` },
        failure: { class: 'action', message: 'the page could not be observed' },
      }
    }

    if (request.action === 'press') {
      try {
        await driver.press(request.key ?? 'Enter')
      } catch (error) {
        lastFailure = 'action'
        lastDetail = error instanceof Error ? error.message : String(error)
        continue
      }
    } else if (request.action === 'scroll') {
      try {
        await driver.scroll(request.dy === undefined ? { target: request.target ?? {} } : { dy: request.dy })
      } catch (error) {
        lastFailure = 'action'
        lastDetail = error instanceof Error ? error.message : String(error)
        continue
      }
    } else if (!isPoint(request.target)) {
      const resolution = resolveTarget(snapshot, request.target ?? {})
      if (resolution.found === undefined) {
        lastFailure = failureOf(resolution)
        lastDetail = resolution.reason
        // Not acted on: there is nothing wrong to retry, only more evidence to gather.
        return {
          ok: false,
          attempts: attempt,
          resolution,
          evidence: evidenceOf(snapshot, resolution.reason),
          failure: { class: lastFailure, message: resolution.reason },
        }
      }
      if (resolution.reason.startsWith('covered by')) {
        return {
          ok: false,
          attempts: attempt,
          resolution,
          evidence: evidenceOf(snapshot, resolution.reason),
          failure: { class: 'obstructed', message: resolution.reason },
        }
      }
      if (!resolution.found.inViewport) {
        try {
          await driver.scroll({ target: request.target ?? {} })
          snapshot = await driver.snapshot()
        } catch (error) {
          lastFailure = 'action'
          lastDetail = error instanceof Error ? error.message : String(error)
          continue
        }
      }
    }
    try {
      if (request.action === 'click') await driver.click(request.target ?? {})
      else if (request.action === 'type') await driver.type(request.target ?? {}, request.text ?? '', request.submit === true)
    } catch (error) {
      lastFailure = 'action'
      lastDetail = error instanceof Error ? error.message : String(error)
      continue
    }

    if (options.verify === undefined) {
      return { ok: true, attempts: attempt, evidence: evidenceOf(snapshot, 'action completed') }
    }
    const verified = await verifyCondition(driver, options.verify, {
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(sleep === undefined ? {} : { sleep }),
    })
    if (verified.ok) {
      return { ok: true, attempts: attempt, evidence: evidenceOf(verified.snapshot ?? snapshot, verified.detail) }
    }
    lastFailure = 'verification'
    lastDetail = verified.detail
    if (attempt < maxAttempts) await sleep(50)
  }

  let snapshot: Snapshot | undefined
  try {
    snapshot = await driver.snapshot()
  } catch {
    // Evidence is best-effort at this point.
  }
  return {
    ok: false,
    attempts: maxAttempts,
    ...(snapshot === undefined ? { evidence: { detail: lastDetail } } : { evidence: evidenceOf(snapshot, lastDetail) }),
    failure: { class: lastFailure, message: lastDetail === '' ? 'the action did not take effect' : lastDetail },
  }
}
