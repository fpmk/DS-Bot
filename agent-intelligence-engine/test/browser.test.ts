import assert from 'node:assert/strict'
import test from 'node:test'
import { performAction, resolveTarget, verifyCondition } from '../lib/browser/index.js'
import type { BrowserDriver, ElementRecord, Snapshot, Target } from '../lib/browser/index.js'

const viewport = { width: 1280, height: 900, dpr: 1, scrollX: 0, scrollY: 0 }

function element(partial: Partial<ElementRecord> & { ref: string }): ElementRecord {
  return {
    role: 'button',
    name: partial.ref,
    tag: 'button',
    bbox: { x: 10, y: 10, width: 100, height: 40 },
    visible: true,
    enabled: true,
    inViewport: true,
    ...partial,
  }
}

function snapshot(elements: ElementRecord[], extra: Partial<Snapshot> = {}): Snapshot {
  return { url: 'https://example.test/app', title: 'App', viewport, elements, dialogs: [], ...extra }
}

class FakeDriver implements BrowserDriver {
  value: Snapshot
  actions: string[] = []
  snapshots = 0
  bodyText = ''
  onAct?: (target: Target, action: string) => void

  constructor(value: Snapshot) {
    this.value = value
  }

  async snapshot(): Promise<Snapshot> {
    this.snapshots += 1
    return this.value
  }

  async click(target: Target): Promise<void> {
    this.actions.push(`click:${target.ref ?? `${target.x},${target.y}`}`)
    this.onAct?.(target, 'click')
  }

  async type(target: Target, text: string): Promise<void> {
    this.actions.push(`type:${target.ref}:${text}`)
    this.onAct?.(target, 'type')
  }

  async press(key: string): Promise<void> {
    this.actions.push(`press:${key}`)
  }

  async scroll(): Promise<void> {
    this.actions.push('scroll')
  }

  async screenshot() {
    return { data: '', mediaType: 'image/png' as const, viewport, fullPage: false }
  }

  async evaluateText(): Promise<string> {
    return this.bodyText
  }

  async sleep(): Promise<void> {}
}

test('targets resolve by ref, role and name, partial text, and point', () => {
  const page = snapshot([
    element({ ref: 'e1', role: 'button', name: 'Connect Wallet' }),
    element({ ref: 'e2', role: 'textbox', name: 'Email', bbox: { x: 10, y: 100, width: 200, height: 30 } }),
  ])
  assert.equal(resolveTarget(page, { ref: 'e1' }).found?.name, 'Connect Wallet')
  assert.equal(resolveTarget(page, { role: 'textbox', name: 'email' }).found?.ref, 'e2')
  assert.equal(resolveTarget(page, { name: 'wallet' }).found?.ref, 'e1')
  assert.equal(resolveTarget(page, { x: 50, y: 40 }).found?.ref, 'e1')
  assert.equal(resolveTarget(page, { x: 50, y: 110 }).found?.ref, 'e2')
  assert.match(resolveTarget(page, { name: 'missing' }).reason, /no visible element/)
})

test('ambiguity lists the candidates instead of choosing one', () => {
  const page = snapshot([
    element({ ref: 'e1', role: 'button', name: 'Delete' }),
    element({ ref: 'e2', role: 'button', name: 'Delete' }),
  ])
  const resolution = resolveTarget(page, { role: 'button', name: 'Delete' })
  assert.equal(resolution.found, undefined)
  assert.deepEqual(resolution.candidates.map(candidate => candidate.ref), ['e1', 'e2'])
  assert.match(resolution.reason, /2 elements match/)
})

test('an obstructed element is reported, not clicked', async () => {
  const driver = new FakeDriver(snapshot([element({ ref: 'e1', name: 'Save', obstructedBy: 'Cookie banner' })]))
  const result = await performAction(driver, { action: 'click', target: { ref: 'e1' } })
  assert.equal(result.ok, false)
  assert.equal(result.failure?.class, 'obstructed')
  assert.deepEqual(driver.actions, [])
})

test('an out-of-viewport element is scrolled into view before the click', async () => {
  const driver = new FakeDriver(snapshot([element({ ref: 'e1', name: 'Next', inViewport: false })]))
  const result = await performAction(driver, { action: 'click', target: { ref: 'e1' } })
  assert.equal(result.ok, true)
  assert.deepEqual(driver.actions, ['scroll', 'click:e1'])
})

test('a verified action succeeds', async () => {
  let open = false
  const driver = new FakeDriver(snapshot([element({ ref: 'e1', name: 'Open' })]))
  driver.onAct = () => { open = true }
  const result = await performAction(driver, { action: 'click', target: { ref: 'e1' } }, {
    verify: { kind: 'custom', check: () => open, description: 'the panel opened' },
  })
  assert.equal(result.ok, true)
  assert.equal(result.attempts, 1)
})

test('a verification failure retries once with a fresh observation', async () => {
  let attempts = 0
  const driver = new FakeDriver(snapshot([element({ ref: 'e1', name: 'Submit' })]))
  driver.onAct = () => { attempts += 1 }
  const result = await performAction(driver, { action: 'click', target: { ref: 'e1' } }, {
    verify: { kind: 'custom', check: () => attempts >= 2, description: 'second click takes effect' },
    timeoutMs: 1,
  })
  assert.equal(result.ok, true)
  assert.equal(result.attempts, 2)
  assert.ok(driver.snapshots >= 2)
})

test('a target that never appears fails without acting', async () => {
  const driver = new FakeDriver(snapshot([element({ ref: 'e1', name: 'Close' })]))
  const result = await performAction(driver, { action: 'click', target: { name: 'Checkout' } })
  assert.equal(result.ok, false)
  assert.equal(result.failure?.class, 'not-found')
  assert.deepEqual(driver.actions, [])
})

test('typing and pressing drive the right driver calls', async () => {
  const driver = new FakeDriver(snapshot([element({ ref: 'e1', role: 'textbox', name: 'Email' })]))
  const typed = await performAction(driver, { action: 'type', target: { ref: 'e1' }, text: 'a@b.test', submit: true })
  assert.equal(typed.ok, true)
  const pressed = await performAction(driver, { action: 'press', key: 'Enter' })
  assert.equal(pressed.ok, true)
  assert.deepEqual(driver.actions, ['type:e1:a@b.test', 'press:Enter'])
})

test('conditions poll until they hold and report the last detail', async () => {
  let calls = 0
  const driver = new FakeDriver(snapshot([], { url: 'https://example.test/start' }))
  const ok = await verifyCondition(driver, {
    kind: 'custom',
    check: () => { calls += 1; return calls >= 3 },
    description: 'third check holds',
  }, { timeoutMs: 100, pollMs: 1, sleep: async () => {} })
  assert.equal(ok.ok, true)
  const never = await verifyCondition(driver, { kind: 'url', contains: '/done' }, { timeoutMs: 1, pollMs: 1, sleep: async () => {} })
  assert.equal(never.ok, false)
  assert.match(never.detail, /start/)
})

test('text conditions use the page text reader', async () => {
  const driver = new FakeDriver(snapshot([]))
  driver.bodyText = 'Wallet connected'
  assert.equal((await verifyCondition(driver, { kind: 'text', contains: 'connected' })).ok, true)
  assert.equal((await verifyCondition(driver, { kind: 'text', contains: 'connected', missing: true })).ok, false)
})
