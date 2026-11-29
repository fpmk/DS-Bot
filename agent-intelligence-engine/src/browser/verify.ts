import { resolveTarget } from './resolve.ts'
import type { BrowserDriver, Condition, Snapshot } from './types.ts'

export interface VerifyOptions {
  timeoutMs?: number
  pollMs?: number
  sleep?: (ms: number) => Promise<void>
}

export interface VerifyResult {
  ok: boolean
  detail: string
  snapshot?: Snapshot
}

const defaultSleep = async (ms: number): Promise<void> => { await new Promise(resolve => setTimeout(resolve, ms)) }

function evaluate(condition: Condition, snapshot: Snapshot, bodyText: string | undefined): { ok: boolean; detail: string } {
  if (condition.kind === 'url') {
    const ok = (condition.equals === undefined || snapshot.url === condition.equals)
      && (condition.contains === undefined || snapshot.url.includes(condition.contains))
    return { ok, detail: `url is ${snapshot.url}` }
  }
  if (condition.kind === 'element') {
    const resolution = resolveTarget(snapshot, condition.target)
    const element = resolution.found
    const visible = element !== undefined && element.visible
    const enabled = element !== undefined && element.enabled
    if (condition.state === 'visible') return { ok: visible, detail: element === undefined ? resolution.reason : `element is ${visible ? 'visible' : 'hidden'}` }
    if (condition.state === 'hidden') return { ok: !visible, detail: element === undefined ? 'element is absent' : `element is ${visible ? 'visible' : 'hidden'}` }
    return { ok: visible && enabled, detail: element === undefined ? resolution.reason : `element is ${enabled ? 'enabled' : 'disabled'}` }
  }
  if (condition.kind === 'text') {
    if (bodyText === undefined) return { ok: false, detail: 'this driver cannot read page text' }
    const present = bodyText.includes(condition.contains)
    return { ok: condition.missing === true ? !present : present, detail: present ? 'text is present' : 'text is absent' }
  }
  try {
    return { ok: condition.check(snapshot), detail: condition.description ?? 'custom condition' }
  } catch (error) {
    return { ok: false, detail: `the condition threw: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Poll a deterministic condition until it holds or the timeout expires. */
export async function verifyCondition(driver: BrowserDriver, condition: Condition, options: VerifyOptions = {}): Promise<VerifyResult> {
  const timeoutMs = options.timeoutMs ?? 2_000
  const pollMs = options.pollMs ?? 100
  const sleep = options.sleep ?? driver.sleep ?? defaultSleep
  const deadline = Date.now() + Math.max(0, timeoutMs)
  let last: { ok: boolean; detail: string } = { ok: false, detail: 'not checked' }
  let snapshot: Snapshot | undefined
  for (;;) {
    try {
      snapshot = await driver.snapshot()
      const bodyText = condition.kind === 'text' ? await driver.evaluateText?.() : undefined
      last = evaluate(condition, snapshot, bodyText)
      if (last.ok) return { ok: true, detail: last.detail, snapshot }
    } catch (error) {
      last = { ok: false, detail: `the check failed: ${error instanceof Error ? error.message : String(error)}` }
    }
    if (Date.now() >= deadline) break
    await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())))
  }
  return { ok: false, detail: last.detail, ...(snapshot === undefined ? {} : { snapshot }) }
}
