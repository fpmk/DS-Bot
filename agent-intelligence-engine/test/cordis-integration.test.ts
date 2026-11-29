// Mounts the plugin in a real Cordis runtime when one is available, so the DSH contract
// is exercised for real: ctx.plugin, provide, inject (including a service that appears
// after mount) and effect teardown. Skips when no Cordis checkout is installed.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

function cordisEntry(): string | undefined {
  const here = resolve(import.meta.dirname, '..')
  const repo = resolve(here, '..')
  const candidates = [
    process.env.DSH_HARNESS === undefined ? undefined : join(process.env.DSH_HARNESS, 'node_modules/@deepseek-ai/cordis/lib/index.js'),
    join(repo, 'ds-bot/dev/harness/node_modules/@deepseek-ai/cordis/lib/index.js'),
    join(repo, 'deepseek-harness/node_modules/@deepseek-ai/cordis/lib/index.js'),
    join(dirname(repo), 'deepseek-harness/node_modules/@deepseek-ai/cordis/lib/index.js'),
  ]
  return candidates.find(candidate => candidate !== undefined && existsSync(candidate))
}

const entry = cordisEntry()

test('the plugin mounts, routes and unloads in a real Cordis runtime', { skip: entry === undefined ? 'no Cordis installation found' : false }, async () => {
  const { Context } = await import(pathToFileURL(entry as string).href)
  const plugin = await import('../lib/index.js')
  const root = new Context()
  const registered = new Set<string>()
  const removed = new Set<string>()
  root.provide('tools', {
    register(definition: { name: string }) {
      registered.add(definition.name)
      return () => removed.add(definition.name)
    },
  })

  const fiber = root.plugin(plugin, { models: { fast: 'alpha/fast' } })
  await fiber
  const engine = root.get('agentIntelligence') as {
    status(): { health: { state: string; modelsKnown: number; capabilities: { llm: boolean } }; mode: string }
    route(operation: { text: string }): { route: { provider: string; model: string } | null }
  }
  assert.equal(engine.status().mode, 'passive')
  assert.deepEqual([...registered].sort(), ['aie_config', 'aie_execute', 'aie_metrics', 'aie_route', 'aie_settings_view', 'aie_status'])

  // A service provided after mount reaches the engine through ctx.inject.
  root.provide('llm', {
    listProviders: () => ['alpha'],
    listModels: (provider: string) => (provider === 'alpha' ? [{ provider: 'alpha', id: 'fast', inputModalities: ['text'] }] : []),
  })
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(engine.status().health.capabilities.llm, true)
  assert.equal(engine.status().health.modelsKnown, 1)
  const decision = engine.route({ text: 'hello' })
  assert.equal(decision.route?.provider, 'alpha')
  assert.equal(decision.route?.model, 'fast')

  await fiber.dispose()
  assert.deepEqual([...removed].sort(), ['aie_config', 'aie_execute', 'aie_metrics', 'aie_route', 'aie_settings_view', 'aie_status'])
})
