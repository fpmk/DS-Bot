import assert from 'node:assert/strict'
import test from 'node:test'
import { browserProviderSpec, conditionFrom, registerBrowserProvider } from '../lib/ds-bot/browser.js'
import type { Snapshot } from '../lib/browser/types.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

function page(elements: Snapshot['elements'], extra: Partial<Snapshot> = {}): Snapshot {
  return { url: 'https://example.test/app', title: 'App', viewport, elements, dialogs: [], ...extra }
}

class FakeSession {
  value: Snapshot
  text = ''
  actions: string[] = []
  opened: string[] = []
  shots = 0

  constructor(value: Snapshot) {
    this.value = value
  }

  async goto(url: string): Promise<void> {
    this.opened.push(url)
    this.value = { ...this.value, url }
  }

  async snapshot(): Promise<Snapshot> {
    return this.value
  }

  async click(): Promise<void> {
    this.actions.push('click')
  }

  async type(_target: unknown, text: string): Promise<void> {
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

  async close(): Promise<void> {}
}

function tool(name: string, vision?: (request: { prompt: string; image: string }) => Promise<{ text: string }>) {
  const spec = browserProviderSpec(vision) as { toolDefs: Array<{ name: string; needsBrowser?: boolean; execute: (args: Record<string, unknown>, env: unknown) => unknown }> }
  const found = spec.toolDefs.find(entry => entry.name === name)
  assert.ok(found, `tool ${name} exists`)
  return found
}

test('browser tool parameters use DSH field specs, not raw JSON Schema', () => {
  const spec = browserProviderSpec() as { toolDefs: Array<{ name: string; parameters: Record<string, unknown> }> }
  const types = new Set(['string', 'number', 'integer', 'boolean', 'null', 'array', 'object', 'json'])
  for (const tool of spec.toolDefs) {
    for (const forbidden of ['type', 'properties', 'required', 'additionalProperties', 'items']) {
      assert.equal(tool.parameters[forbidden], undefined, `${tool.name} must not pass a raw JSON Schema key "${forbidden}"`)
    }
    for (const [field, value] of Object.entries(tool.parameters)) {
      const schema = value as { type?: string; required?: unknown }
      assert.equal(typeof schema, 'object', `${tool.name}.${field} is a value schema object`)
      assert.ok(types.has(schema.type ?? ''), `${tool.name}.${field} has a supported type`)
      assert.notEqual(typeof schema.required, 'object', `${tool.name}.${field}.required is a flag, not a list`)
    }
  }
  const act = spec.toolDefs.find(tool => tool.name === 'aie_browser_act')!
  assert.deepEqual((act.parameters.action as { enum?: string[] }).enum, ['click', 'type', 'press', 'scroll'])
})

test('the provider declares the browser slot and its tools', () => {
  const spec = browserProviderSpec() as { id: string; toolPrefixes: string[]; toolDefs: unknown[]; openSession: unknown; supportsGrants: boolean }
  assert.equal(spec.id, 'aie:browser')
  assert.equal(spec.toolPrefixes.length, 7)
  assert.equal(spec.toolDefs.length, 7)
  assert.equal(typeof spec.openSession, 'function')
  assert.equal(spec.supportsGrants, true)
})

test('snapshot returns refs, boxes and the recorded viewport', async () => {
  const session = new FakeSession(page([
    { ref: 'e1', role: 'button', name: 'Connect Wallet', tag: 'button', bbox: { x: 10, y: 20, width: 100, height: 40 }, visible: true, enabled: true, inViewport: true },
  ]))
  const result = JSON.parse(String(await tool('aie_browser_snapshot').execute({}, { session, botId: 'b' })))
  assert.equal(result.viewport.width, 1280)
  assert.equal(result.elements[0].ref, 'e1')
  assert.match(result.summary, /Connect Wallet/)
})

test('act clicks, verifies the condition and reports success', async () => {
  const session = new FakeSession(page([
    { ref: 'e1', role: 'button', name: 'Go', tag: 'button', bbox: { x: 0, y: 0, width: 10, height: 10 }, visible: true, enabled: true, inViewport: true },
  ]))
  let clicked = false
  session.click = async () => { clicked = true; session.text = 'clicked' }
  const result = JSON.parse(String(await tool('aie_browser_act').execute({
    action: 'click',
    ref: 'e1',
    expect: { kind: 'text', contains: 'clicked' },
    timeoutMs: 50,
  }, { session, botId: 'b' })))
  assert.equal(result.ok, true)
  assert.equal(clicked, true)
})

test('act refuses an ambiguous target without clicking', async () => {
  const session = new FakeSession(page([
    { ref: 'e1', role: 'button', name: 'Delete', tag: 'button', bbox: { x: 0, y: 0, width: 10, height: 10 }, visible: true, enabled: true, inViewport: true },
    { ref: 'e2', role: 'button', name: 'Delete', tag: 'button', bbox: { x: 20, y: 0, width: 10, height: 10 }, visible: true, enabled: true, inViewport: true },
  ]))
  const result = JSON.parse(String(await tool('aie_browser_act').execute({ action: 'click', name: 'Delete' }, { session, botId: 'b' })))
  assert.equal(result.ok, false)
  assert.equal(result.failure.class, 'ambiguous')
  assert.deepEqual(session.actions, [])
})

test('a planned UI test verifies checks and classifies a defect', async () => {
  const session = new FakeSession(page([]))
  const passing = JSON.parse(String(await tool('aie_browser_test').execute({
    objective: 'the page is ready',
    checks: [{ description: 'url is the app', condition: { kind: 'url', contains: '/app' } }],
  }, { session, botId: 'b' })))
  assert.equal(passing.ok, true)
  const failing = JSON.parse(String(await tool('aie_browser_test').execute({
    objective: 'shows a receipt',
    checks: [{ description: 'receipt is visible', condition: { kind: 'text', contains: 'receipt' }, timeoutMs: 1 }],
  }, { session, botId: 'b' })))
  assert.equal(failing.ok, false)
  assert.equal(failing.classification, 'application')
})

test('vision locates a target and reports viewport-tied coordinates', async () => {
  const session = new FakeSession(page([]))
  const vision = async () => ({ text: JSON.stringify({ targets: [{ target: 'Connect', location: { x: 100, y: 200 }, confidence: 0.9, interaction: 'click' }] }) })
  const result = JSON.parse(String(await tool('aie_browser_look', vision).execute({ target: 'Connect' }, { session, botId: 'b' })))
  assert.equal(result.ok, true)
  assert.equal(result.location.x, 100)
  assert.equal(result.screenshot.width, 1280)
})

test('hybrid clicking falls back to vision coordinates when the DOM cannot resolve', async () => {
  const session = new FakeSession(page([]))
  const vision = async () => ({ text: JSON.stringify({ targets: [{ target: 'Connect', location: { x: 50, y: 60 }, confidence: 0.9 }] }) })
  const result = JSON.parse(String(await tool('aie_browser_act', vision).execute({ action: 'click', name: 'Connect' }, { session, botId: 'b' })))
  assert.equal(result.ok, true)
  assert.equal(result.strategy, 'hybrid')
  assert.deepEqual(session.actions, ['click'])
})

test('without vision the DOM diagnosis stands and nothing is clicked', async () => {
  const session = new FakeSession(page([]))
  const result = JSON.parse(String(await tool('aie_browser_act').execute({ action: 'click', name: 'Connect' }, { session, botId: 'b' })))
  assert.equal(result.ok, false)
  assert.equal(result.strategy, 'dom')
  assert.equal(result.failure.class, 'not-found')
  assert.deepEqual(session.actions, [])
})

test('look without a vision model says so instead of failing silently', async () => {
  const session = new FakeSession(page([]))
  const result = JSON.parse(String(await tool('aie_browser_look').execute({ target: 'Connect' }, { session, botId: 'b' })))
  assert.equal(result.ok, false)
  assert.match(result.error, /no vision model/)
})

test('wait uses the condition and reports the detail', async () => {
  const session = new FakeSession(page([]))
  session.value = page([], { url: 'https://example.test/done' })
  const result = JSON.parse(String(await tool('aie_browser_wait').execute({ condition: { kind: 'url', contains: '/done' }, timeoutMs: 10 }, { session, botId: 'b' })))
  assert.equal(result.ok, true)
})

test('shot returns image bytes plus pixel metadata', async () => {
  const session = new FakeSession(page([]))
  const result = await tool('aie_browser_shot').execute({ fullPage: false }, { session, botId: 'b' }) as { text: string; image: string }
  assert.equal(result.image, 'cG5n')
  assert.match(result.text, /1280x900/)
  assert.equal(session.shots, 1)
})

test('open navigates and returns the new snapshot', async () => {
  const session = new FakeSession(page([]))
  const result = JSON.parse(String(await tool('aie_browser_open').execute({ url: 'https://example.test/x' }, { session, botId: 'b' })))
  assert.deepEqual(session.opened, ['https://example.test/x'])
  assert.equal(result.url, 'https://example.test/x')
})

test('conditions are data-only and reject unknown kinds', () => {
  assert.deepEqual(conditionFrom({ kind: 'url', contains: '/a' }), { kind: 'url', contains: '/a' })
  assert.deepEqual(conditionFrom({ kind: 'element', ref: 'e1', state: 'visible' }), { kind: 'element', target: { ref: 'e1' }, state: 'visible' })
  assert.equal(conditionFrom({ kind: 'script', code: 'x' }), undefined)
  assert.equal(conditionFrom(null), undefined)
})

test('registerBrowserProvider registers through the DS Bot service', () => {
  const registered: Array<Record<string, unknown>> = []
  let disposed = false
  const ctx = {
    get: () => ({
      registerProvider: (spec: unknown) => { registered.push(spec as Record<string, unknown>); return () => { disposed = true } },
    }),
  }
  const dispose = registerBrowserProvider(ctx as never)
  assert.equal(registered.length, 1)
  assert.equal(registered[0]?.id, 'aie:browser')
  dispose?.()
  assert.equal(disposed, true)
})
