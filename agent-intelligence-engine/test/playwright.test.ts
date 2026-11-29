// Real-browser smoke test. Skips when no Chromium is installed for this playwright-core,
// so the suite stays usable on a machine that never installed one.
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { performAction } from '../lib/browser/actions.js'
import { openPlaywrightSession } from '../lib/browser/playwright.js'

// playwright-core pins one revision; a machine usually has another installed. Reuse any
// installed headless shell so the smoke test runs where a shell exists at all.
async function installedShell(): Promise<string | undefined> {
  const roots = [
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ]
  for (const root of roots) {
    if (!existsSync(root)) continue
    for (const entry of await readdir(root)) {
      if (!entry.startsWith('chromium_headless_shell-')) continue
      const binary = join(root, entry, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell')
      if (existsSync(binary)) return binary
      const linuxBinary = join(root, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
      if (existsSync(linuxBinary)) return linuxBinary
    }
  }
  return undefined
}

test('a real headless Chromium serves snapshot, action and verification', async () => {
  let session: Awaited<ReturnType<typeof openPlaywrightSession>> | undefined
  const dir = await mkdtemp(join(tmpdir(), 'aie-pw-'))
  try {
    const shell = await installedShell()
    try {
      session = await openPlaywrightSession({ botId: 'b1', profileDir: dir, headless: true, ...(shell === undefined ? {} : { executablePath: shell }) })
    } catch (error) {
      // No Chromium installed: the fake-driver tests cover the logic. A shell that exists
      // but cannot drive the session is a real failure and must not pass silently.
      if (shell !== undefined) throw error
      return
    }
    const html = '<button onclick="document.body.innerText=\'clicked\'">Go</button>'
    await session.goto(`data:text/html,${encodeURIComponent(html)}`)
    const snapshot = await session.snapshot()
    assert.equal(snapshot.viewport.width > 0, true)
    const button = snapshot.elements.find(element => element.name === 'Go')
    assert.ok(button, 'the button is in the snapshot')
    const result = await performAction(session, { action: 'click', target: { role: 'button', name: 'Go' } }, {
      verify: { kind: 'text', contains: 'clicked' },
      timeoutMs: 1_000,
    })
    assert.equal(result.ok, true)
    assert.equal(result.failure, undefined)
  } finally {
    await session?.close()
    await rm(dir, { recursive: true, force: true })
  }
})
