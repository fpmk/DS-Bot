import { chromium } from 'playwright-core'
import { resolveTarget } from './resolve.ts'
import type {
  BrowserDriver,
  ElementRecord,
  Measurement,
  MeasureSpec,
  RunDiagnostics,
  Screenshot,
  Snapshot,
  Target,
} from './types.ts'

export interface PlaywrightSession extends BrowserDriver {
  goto(url: string): Promise<void>
  close(): Promise<void>
  authorize?: (action: Record<string, unknown>) => Promise<void> | undefined
}

export interface PlaywrightOpenOptions {
  botId: string
  profileDir: string
  headless?: boolean
  executablePath?: string
  connect?: (botId: string) => Promise<string>
  authorize?: (action: Record<string, unknown>) => Promise<void> | undefined
}

interface RawElement extends ElementRecord {
  selector: string
}


/**
 * The measurement script is fixed: the spec travels as a JSON payload and never becomes
 * code, so a declared measurement cannot run anything the whitelists did not allow.
 */
const MEASURE_SCRIPT = `(payload) => {
  const round = value => Math.round(value * 100) / 100
  const box = el => { const rect = el.getBoundingClientRect(); return { x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height) } }
  const find = selector => selector === null ? null : document.querySelector(selector)
  const missing = { ok: false, detail: 'the element was not found on the page', values: {} }
  const roleOf = el => el.getAttribute('role') || ({ BUTTON: 'button', A: 'link', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button' }[el.tagName] || 'generic')
  const labelsOf = el => {
    const labelled = el.getAttribute('aria-labelledby')
    if (labelled) {
      const parts = labelled.split(/\\s+/).map(id => document.getElementById(id)).filter(Boolean).map(node => (node.textContent || '').trim()).filter(Boolean)
      if (parts.length) return parts.join(' | ')
    }
    if (el.labels && el.labels.length) return Array.from(el.labels).map(node => (node.textContent || '').trim()).filter(Boolean).join(' | ')
    return el.getAttribute('aria-label') || ''
  }
  if (payload.op === 'geometry') {
    const el = find(payload.selector)
    if (!el) return missing
    const rect = box(el)
    if (payload.of === 'width') return { ok: true, detail: 'width is ' + rect.width + ' px', values: { width: rect.width } }
    if (payload.of === 'height') return { ok: true, detail: 'height is ' + rect.height + ' px', values: { height: rect.height } }
    return { ok: true, detail: 'box is ' + rect.width + ' x ' + rect.height + ' px', values: { width: rect.width, height: rect.height, x: rect.x, y: rect.y, area: round(rect.width * rect.height) } }
  }
  if (payload.op === 'equal') {
    const boxes = payload.selectors.map(selector => { const el = find(selector); return el ? box(el) : null })
    if (boxes.some(item => item === null)) return missing
    const sizes = boxes.map(item => item[payload.property])
    let maxDelta = 0
    for (let i = 0; i < sizes.length; i += 1) for (let j = i + 1; j < sizes.length; j += 1) maxDelta = Math.max(maxDelta, Math.abs(sizes[i] - sizes[j]))
    const tolerance = payload.tolerance
    return {
      ok: maxDelta <= tolerance,
      detail: payload.property + ' across ' + sizes.length + ' elements: delta ' + round(maxDelta) + ' px (max ' + tolerance + ' px)',
      values: { maxDelta: round(maxDelta), tolerance, count: sizes.length },
    }
  }
  if (payload.op === 'square') {
    const el = find(payload.selector)
    if (!el) return missing
    const rect = box(el)
    const delta = Math.abs(rect.height - rect.width)
    return {
      ok: delta <= payload.tolerance,
      detail: 'height ' + rect.height + ' vs width ' + rect.width + ' (delta ' + round(delta) + ' px, max ' + payload.tolerance + ' px)',
      values: { width: rect.width, height: rect.height, delta: round(delta), tolerance: payload.tolerance },
    }
  }
  if (payload.op === 'scroll') {
    const el = payload.selector === null ? document.documentElement : find(payload.selector)
    if (!el) return missing
    const deltaX = round(el.scrollWidth - el.clientWidth)
    const deltaY = round(el.scrollHeight - el.clientHeight)
    const overflowX = deltaX > 0.5
    const overflowY = deltaY > 0.5
    return {
      ok: payload.axis === 'x' ? !overflowX : payload.axis === 'y' ? !overflowY : (!overflowX && !overflowY),
      detail: 'scrollWidth ' + el.scrollWidth + ' vs clientWidth ' + el.clientWidth + ' (delta ' + deltaX + ' px), scrollHeight ' + el.scrollHeight + ' vs clientHeight ' + el.clientHeight + ' (delta ' + deltaY + ' px)',
      values: { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, deltaX, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, deltaY },
    }
  }
  if (payload.op === 'style') {
    const el = find(payload.selector)
    if (!el) return missing
    const style = getComputedStyle(el)
    const values = {}
    for (const property of payload.properties) values[property] = style.getPropertyValue(property).trim()
    return { ok: true, detail: payload.properties.map(property => property + '=' + JSON.stringify(values[property])).join(', '), values }
  }
  if (payload.op === 'attributes') {
    const el = find(payload.selector)
    if (!el) return missing
    const values = {}
    for (const name of payload.names) {
      if (name === 'labels') values[name] = labelsOf(el)
      else if (name === 'role') values[name] = roleOf(el)
      else values[name] = el.getAttribute(name)
    }
    return { ok: true, detail: payload.names.map(name => name + '=' + JSON.stringify(values[name])).join(', '), values }
  }
  return { ok: false, detail: 'unsupported measurement: ' + payload.op, values: {} }
}`

const DIAGNOSTICS_CAP = 300

const SNAPSHOT_SCRIPT = `(() => {
  const seen = []
  const selector = 'a[href],button,input,select,textarea,summary,[role],[contenteditable="true"],[tabindex]:not([tabindex="-1"])'
  const visible = el => {
    const style = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0 && box.width > 0 && box.height > 0
  }
  const pathOf = el => {
    const parts = []
    while (el && el.nodeType === 1 && el !== document.body) {
      let index = 1
      let sibling = el
      while ((sibling = sibling.previousElementSibling)) if (sibling.tagName === el.tagName) index += 1
      parts.unshift(el.tagName.toLowerCase() + ':nth-of-type(' + index + ')')
      el = el.parentElement
    }
    return parts.length ? 'body > ' + parts.join(' > ') : 'body'
  }
  const nameOf = el => (el.getAttribute('aria-label') || el.getAttribute('title') || (el.innerText || '').trim() || el.getAttribute('placeholder') || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').slice(0, 120)
  const roleOf = el => el.getAttribute('role') || ({
    BUTTON: 'button', A: 'link', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button',
  }[el.tagName] || (el.tagName === 'INPUT'
    ? (el.type === 'checkbox' ? 'checkbox' : el.type === 'radio' ? 'radio' : el.type === 'submit' || el.type === 'button' ? 'button' : 'textbox')
    : 'generic'))
  for (const el of Array.from(document.querySelectorAll(selector))) {
    if (!visible(el)) continue
    const box = el.getBoundingClientRect()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const top = document.elementFromPoint(x, y)
    const obstructed = top && top !== el && !el.contains(top) && !top.contains(el)
      ? (nameOf(top) || top.tagName.toLowerCase())
      : undefined
    seen.push({
      ref: 'e' + (seen.length + 1),
      role: roleOf(el),
      name: nameOf(el) || el.tagName.toLowerCase(),
      tag: el.tagName.toLowerCase(),
      bbox: { x: box.x, y: box.y, width: box.width, height: box.height },
      visible: true,
      enabled: !(el.disabled === true),
      inViewport: x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight,
      ...(obstructed ? { obstructedBy: obstructed } : {}),
      selector: pathOf(el),
    })
  }
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"],dialog[open]'))
    .filter(el => visible(el))
    .map(el => nameOf(el) || 'dialog')
  return {
    url: location.href,
    title: document.title,
    viewport: { width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1, scrollX: scrollX || 0, scrollY: scrollY || 0 },
    elements: seen,
    dialogs,
  }
})()`

function riskyKind(label: string): string | undefined {
  if (/\b(pay|purchase|checkout|buy)\b/i.test(label)) return 'payment'
  if (/\b(delete|remove|destroy)\b/i.test(label)) return 'delete'
  if (/\b(upload|attach)\b/i.test(label)) return 'upload'
  if (/\b(download|export)\b/i.test(label)) return 'download'
  return undefined
}

export async function openPlaywrightSession(options: PlaywrightOpenOptions): Promise<PlaywrightSession> {
  const connect = options.connect
  const context = connect !== undefined
    ? await (async () => {
        const browser = await chromium.connectOverCDP(await connect(options.botId))
        return browser.contexts()[0] ?? await browser.newContext()
      })()
    : await chromium.launchPersistentContext(options.profileDir, {
        headless: options.headless !== false,
        viewport: { width: 1280, height: 900 },
        acceptDownloads: true,
        ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
        args: ['--no-first-run', '--no-default-browser-check'],
      })
  const selectors = new Map<string, string>()
  let page = context.pages()[0] ?? await context.newPage()

  // What the page reports while the checks run. One record per event, capped, so a page
  // that logs in a loop cannot grow the run's memory without bound.
  const capture: RunDiagnostics = { console: [], pageErrors: [], failedRequests: [] }
  const attached = new WeakSet<object>()
  const cap = <T>(list: T[]): void => { if (list.length > DIAGNOSTICS_CAP) list.splice(0, list.length - DIAGNOSTICS_CAP) }
  const attach = (target: typeof page): void => {
    if (attached.has(target)) return
    attached.add(target)
    target.on('console', message => {
      const location = message.location()
      capture.console.push({
        level: String(message.type()),
        text: message.text().slice(0, 2_000),
        at: Date.now(),
        ...(typeof location?.url === 'string' && location.url !== '' ? { url: location.url } : {}),
      })
      cap(capture.console)
    })
    target.on('pageerror', error => {
      capture.pageErrors.push({ message: String(error).slice(0, 2_000), at: Date.now() })
      cap(capture.pageErrors)
    })
    target.on('requestfailed', request => {
      const failure = request.failure()
      capture.failedRequests.push({
        url: request.url(),
        method: request.method(),
        failure: failure?.errorText ?? 'failed',
        at: Date.now(),
      })
      cap(capture.failedRequests)
    })
  }
  for (const existing of context.pages()) attach(existing)
  context.on('page', entry => attach(entry))

  const current = (): typeof page => {
    const pages = context.pages()
    if (pages.length > 0) page = pages[pages.length - 1] as typeof page
    return page
  }

  const session: PlaywrightSession = {
    ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
    async goto(url: string): Promise<void> {
      await current().goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    },
    async snapshot(): Promise<Snapshot> {
      const raw = await current().evaluate(SNAPSHOT_SCRIPT) as { elements: RawElement[] } & Snapshot
      selectors.clear()
      const elements: ElementRecord[] = raw.elements.map(element => {
        const { selector, ...record } = element
        selectors.set(record.ref, selector)
        return record
      })
      return {
        url: raw.url,
        title: raw.title,
        viewport: raw.viewport,
        dialogs: raw.dialogs,
        elements,
      }
    },
    async click(target: Target): Promise<void> {
      if (target.x !== undefined && target.y !== undefined && target.ref === undefined && target.role === undefined && target.name === undefined && target.text === undefined) {
        await current().mouse.click(target.x, target.y)
        return
      }
      const locator = await locate(target)
      const label = target.name ?? target.text ?? target.ref ?? 'element'
      const kind = riskyKind(label)
      if (kind !== undefined) await session.authorize?.({ kind, label, host: new URL(current().url()).hostname, evidenceComplete: false })
      await locator.click({ timeout: 5_000 })
    },
    async type(target: Target, text: string, submit?: boolean): Promise<void> {
      const locator = await locate(target)
      await locator.fill(text, { timeout: 5_000 })
      if (submit === true) await current().keyboard.press('Enter')
    },
    async press(key: string): Promise<void> {
      await current().keyboard.press(key)
    },
    async scroll(target?: { dy: number } | { target: Target }): Promise<void> {
      if (target !== undefined && 'dy' in target) {
        await current().mouse.wheel(0, target.dy)
        return
      }
      if (target !== undefined && 'target' in target) await (await locate(target.target)).scrollIntoViewIfNeeded()
    },
    async screenshot(options?: { fullPage?: boolean }): Promise<Screenshot> {
      const buffer = await current().screenshot({ type: 'png', fullPage: options?.fullPage === true })
      const viewport = await current().evaluate(`({ width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1, scrollX: scrollX || 0, scrollY: scrollY || 0 })`) as Screenshot['viewport']
      return { data: buffer.toString('base64'), mediaType: 'image/png', viewport, fullPage: options?.fullPage === true }
    },
    async evaluateText(): Promise<string> {
      return await current().evaluate(`document.body ? document.body.innerText || '' : ''`) as string
    },
    async measure(spec: MeasureSpec): Promise<Measurement> {
      if (spec.measure === 'count' || spec.measure === 'duration') {
        return { measure: spec.measure, ok: false, detail: 'the driver does not evaluate this measurement', values: {} }
      }
      // Resolving a target is the snapshot's job: a ref, a role and name, or text all come
      // out of one snapshot, and that same snapshot carries the selector for the page.
      const snapshot = await session.snapshot()
      const selectorOf = (target: Target): { selector?: string; reason?: string } => {
        const resolution = resolveTarget(snapshot, target)
        if (resolution.found === undefined) return { reason: resolution.reason }
        const selector = selectors.get(resolution.found.ref)
        return selector === undefined ? { reason: `no selector is known for ${resolution.found.ref}` } : { selector }
      }
      const unmeasured = (reason: string): Measurement => ({ measure: spec.measure, ok: false, detail: reason, values: {} })
      let payload: Record<string, unknown>
      if (spec.measure === 'geometry' || spec.measure === 'style' || spec.measure === 'attributes') {
        const found = selectorOf(spec.target)
        if (found.selector === undefined) return unmeasured(found.reason ?? 'the target could not be resolved')
        payload = { op: spec.measure, selector: found.selector }
        if (spec.measure === 'geometry') payload.of = spec.of ?? 'box'
        if (spec.measure === 'style') payload.properties = spec.properties ?? []
        if (spec.measure === 'attributes') payload.names = spec.names ?? []
      } else if (spec.measure === 'square') {
        const found = selectorOf(spec.target)
        if (found.selector === undefined) return unmeasured(found.reason ?? 'the target could not be resolved')
        payload = { op: 'square', selector: found.selector, tolerance: spec.tolerance ?? 0.5 }
      } else if (spec.measure === 'equal') {
        const found = spec.targets.map(selectorOf)
        const missing = found.find(entry => entry.selector === undefined)
        if (missing !== undefined) return unmeasured(missing.reason ?? 'a target could not be resolved')
        payload = {
          op: 'equal',
          selectors: found.map(entry => entry.selector),
          property: spec.property,
          tolerance: spec.tolerance ?? 0.5,
        }
      } else {
        const found = spec.target === undefined ? undefined : selectorOf(spec.target)
        if (found !== undefined && found.selector === undefined) return unmeasured(found.reason ?? 'the target could not be resolved')
        payload = { op: 'scroll', selector: found?.selector ?? null, axis: spec.axis ?? 'both' }
      }
      const raw = await current().evaluate(MEASURE_SCRIPT, payload) as {
        ok?: boolean
        detail?: string
        values?: Record<string, number | string | null>
      }
      return {
        measure: spec.measure,
        ok: raw?.ok === true,
        detail: typeof raw?.detail === 'string' ? raw.detail : '',
        values: raw?.values ?? {},
      }
    },
    diagnostics(): RunDiagnostics {
      return {
        console: [...capture.console],
        pageErrors: [...capture.pageErrors],
        failedRequests: [...capture.failedRequests],
      }
    },
    async setViewport(size: { width: number; height: number }): Promise<void> {
      await current().setViewportSize({ width: size.width, height: size.height })
    },
    async close(): Promise<void> {
      if (connect !== undefined) return
      await context.close().catch(() => {})
    },
  }

  async function locate(target: Target) {
    const page = current()
    if (target.ref !== undefined) {
      const selector = selectors.get(target.ref)
      if (selector === undefined) throw new Error(`unknown ref ${target.ref}; take a new snapshot`)
      return page.locator(selector).first()
    }
    if (target.role !== undefined) {
      const byRole = page.getByRole(target.role as never, { name: target.name ?? target.text, exact: false })
      return byRole.first()
    }
    if (target.name !== undefined || target.text !== undefined) return page.getByText(target.name ?? target.text ?? '', { exact: false }).first()
    if (target.x !== undefined && target.y !== undefined) return page.locator(`body`).first()
    throw new Error('the target names no ref, role, name or point')
  }

  return session
}
