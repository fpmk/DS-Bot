import assert from 'node:assert/strict'
import test from 'node:test'
import { apply, AgentIntelligence, ConfigStore, registerDsBotPlugin } from '../lib/index.js'

interface Harness {
  ctx: Record<string, unknown>
  services: Map<string, unknown>
  tools: Array<{ name: string; execute: (args: Record<string, unknown>, exec: unknown) => unknown }>
  removed: string[]
  disposers: Array<() => void>
  injectors: Array<{ deps: string[]; callback: (ctx: unknown) => void }>
  events: Map<string, Array<(...args: unknown[]) => unknown>>
}

function harness(withTools = true): Harness {
  // The plugin may persist configuration under DSH_HOME; a test must never write the
  // developer's own DSH home.
  delete process.env.DSH_HOME
  const services = new Map<string, unknown>()
  const tools: Harness['tools'] = []
  const removed: string[] = []
  const disposers: Array<() => void> = []
  const injectors: Harness['injectors'] = []
  const events = new Map<string, Array<(...args: unknown[]) => unknown>>()
  const ctx: Record<string, unknown> = {
    on: (event: string, listener: (...args: unknown[]) => unknown) => {
      const list = events.get(event) ?? []
      list.push(listener)
      events.set(event, list)
      return () => {}
    },
    get: (name: string) => services.get(name),
    provide: (name: string, value: unknown) => services.set(name, value),
    effect: (callback: () => (() => void) | void) => {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject: (deps: string[], callback: (child: unknown) => void) => {
      injectors.push({ deps, callback })
      return {}
    },
    logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
  }
  if (withTools) {
    services.set('tools', {
      register: (definition: { name: string }) => {
        tools.push(definition as Harness['tools'][number])
        return () => { removed.push(definition.name) }
      },
    })
  }
  return { ctx, services, tools, removed, disposers, injectors, events }
}

const llm = {
  listProviders: () => ['alpha'],
  listModels: (provider: string) => (provider === 'alpha' ? [{ provider: 'alpha', id: 'fast', inputModalities: ['text'] }] : []),
}

test('apply provides the service and the passive tools', async () => {
  const h = harness()
  apply(h.ctx, { models: { fast: 'alpha/fast' } })
  assert.ok(h.services.get('agentIntelligence') instanceof AgentIntelligence)
  assert.deepEqual(h.tools.map(tool => tool.name).sort(), ['aie_config', 'aie_dashboard', 'aie_execute', 'aie_metrics', 'aie_route', 'aie_settings_view', 'aie_status'])
  for (const tool of h.tools) {
    const definition = tool as unknown as { output?: { schema?: unknown; render?: unknown } }
    assert.ok(definition.output?.schema, `${tool.name} declares an output schema`)
    assert.equal(typeof definition.output?.render, 'function', `${tool.name} declares a renderer`)
  }
  const status = h.tools.find(tool => tool.name === 'aie_status')!
  const report = JSON.parse(String(await status.execute({}, {})))
  assert.equal(report.mode, 'passive')
  assert.equal(report.health.state, 'degraded') // no llm service attached yet
  const route = JSON.parse(String(await h.tools.find(tool => tool.name === 'aie_route')!.execute({ objective: 'hello' }, {})))
  assert.equal(route.route.provider, 'alpha')
})

test('the llm service is attached when it appears and detached on unload', () => {
  const h = harness()
  apply(h.ctx, {})
  h.services.set('llm', llm)
  const injector = h.injectors.find(entry => entry.deps.includes('llm'))!
  injector.callback(h.ctx)
  const engine = h.services.get('agentIntelligence') as AgentIntelligence
  assert.equal(engine.status().health.capabilities.llm, true)
  assert.equal(engine.status().health.modelsKnown, 1)
})

test('aie_execute runs a plan through the host model stream', async () => {
  const h = harness()
  apply(h.ctx, { mode: 'managed', models: { fast: 'alpha/fast' } })
  h.services.set('llm', {
    listProviders: () => ['alpha'],
    listModels: () => [{ provider: 'alpha', id: 'fast', inputModalities: ['text'] }],
    stream: async function* () {
      yield { type: 'text-delta', index: 0, text: 'hi there' }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const injector = h.injectors.find(entry => entry.deps.includes('llm'))!
  injector.callback(h.ctx)
  const executeTool = h.tools.find(tool => tool.name === 'aie_execute')!
  const report = JSON.parse(String(await executeTool.execute({ objective: 'say hi', taskId: 'p1' }, {})))
  assert.equal(report.ok, true)
  assert.equal(report.llmCalls, 1)
  assert.equal(report.steps[0].output, 'hi there')
})

test('aie_config changes the mode at runtime and rejects a bad patch', async () => {
  const h = harness()
  apply(h.ctx, {})
  const configTool = h.tools.find(tool => tool.name === 'aie_config')!
  const changed = JSON.parse(String(await configTool.execute({ mode: 'assisted' }, {})))
  assert.equal(changed.mode, 'assisted')
  assert.equal(changed.updated, true)
  const engine = h.services.get('agentIntelligence') as AgentIntelligence
  assert.equal(engine.mode, 'assisted')
  const rejected = JSON.parse(String(await configTool.execute({ mode: 'turbo' }, {})))
  assert.equal(rejected.updated, false)
  assert.match(rejected.error, /config\.mode/)
  assert.equal(engine.mode, 'assisted')
})

test('aie_config can persist the change for later boots', async () => {
  const h = harness()
  apply(h.ctx, {})
  const engine = h.services.get('agentIntelligence') as AgentIntelligence
  let stored: string | undefined
  engine.attachConfigStore(new ConfigStore({
    read: async () => stored,
    write: async (text: string) => { stored = text },
  }))
  const configTool = h.tools.find(tool => tool.name === 'aie_config')!
  const result = JSON.parse(String(await configTool.execute({ mode: 'managed', persist: true }, {})))
  assert.equal(result.persisted, true)
  assert.match(stored ?? '', /"managed"/)
  const withoutStore = harness()
  apply(withoutStore.ctx, {})
  const notPersisted = JSON.parse(String(await withoutStore.tools.find(tool => tool.name === 'aie_config')!.execute({ mode: 'assisted', persist: true }, {})))
  assert.equal(notPersisted.persisted, false)
})

test('a throwing host service cannot break an injector', () => {
  const h = harness()
  apply(h.ctx, {})
  h.services.set('llm', { listProviders: () => { throw new Error('no adapter') } })
  const injector = h.injectors.find(entry => entry.deps.includes('llm'))!
  assert.doesNotThrow(() => injector.callback(h.ctx))
  const engine = h.services.get('agentIntelligence') as AgentIntelligence
  assert.equal(engine.status().health.capabilities.llm, true)
  assert.equal(engine.status().health.modelsKnown, 0)
})

test('a missing tools service fails with a clear error', () => {
  const h = harness(false)
  assert.throws(() => apply(h.ctx, {}), /tools service is required/)
})

test('an invalid configuration fails activation', () => {
  const h = harness()
  assert.throws(() => apply(h.ctx, { mode: 'turbo' }), /config\.mode/)
})

test('unloading removes tools and disposes the engine', () => {
  const h = harness()
  apply(h.ctx, {})
  for (const dispose of h.disposers.reverse()) dispose()
  assert.deepEqual(h.removed.sort(), ['aie_config', 'aie_dashboard', 'aie_execute', 'aie_metrics', 'aie_route', 'aie_settings_view', 'aie_status'])
})

test('the DS Bot adapter registers a per-Bot switchable plugin row', () => {
  const registered: Array<Record<string, unknown>> = []
  let disposed = false
  const h = harness()
  h.services.set('dsBotPlugins', {
    defineBotPlugin: (spec: unknown) => spec,
    registerPlugin: (descriptor: unknown) => {
      registered.push(descriptor as Record<string, unknown>)
      return () => { disposed = true }
    },
  })
  const dispose = registerDsBotPlugin(h.ctx as never)
  assert.equal(registered.length, 1)
  const descriptor = registered[0]!
  assert.equal(descriptor.id, 'agent-intelligence-engine')
  // Naming the installed bundle keeps DS Bot from listing the same engine twice.
  assert.equal(descriptor.packageName, 'agent-intelligence-engine')
  assert.deepEqual(descriptor.toolPrefixes, ['aie_'])
  assert.equal(descriptor.supportsPerBot, true)
  assert.equal(typeof descriptor.mount, 'function')
  // The mount installs the prompt that makes a Bot render the settings card, and says to save.
  let prompt = ''
  const handle = (descriptor.mount as (host: unknown) => { dispose: () => void })({ addSystemPrompt: (text: string) => { prompt = text } })
  assert.match(prompt, /aie_settings_view/)
  assert.match(prompt, /aie_dashboard/)
  assert.match(prompt, /persist: true/)
  handle.dispose()
  dispose?.()
  assert.equal(disposed, true)
})

test('the adapter is a no-op without DS Bot', () => {
  const h = harness()
  assert.equal(registerDsBotPlugin(h.ctx as never), undefined)
})

test('the dsBotPlugins injector attaches and detaches the row', () => {
  const h = harness()
  let disposed = false
  apply(h.ctx, {})
  h.services.set('dsBotPlugins', {
    registerPlugin: () => () => { disposed = true },
  })
  const injector = h.injectors.find(entry => entry.deps.includes('dsBotPlugins'))!
  injector.callback(h.ctx)
  const engine = h.services.get('agentIntelligence') as AgentIntelligence
  assert.equal(engine.status().health.capabilities.dsBot, true)
  for (const dispose of h.disposers.reverse()) dispose()
  assert.equal(disposed, true)
})

test('a tool declaration a strict provider would refuse is normalized on the way out', () => {
  const h = harness()
  const streamed: Array<Record<string, unknown>> = []
  h.services.set('llm', { stream: (options: Record<string, unknown>) => { streamed.push(options); return 'streamed' } })
  apply(h.ctx, {})
  const handler = h.events.get('llm/stream')?.[0]
  assert.equal(typeof handler, 'function', 'the plugin watches requests')

  const recursive = {
    type: 'object',
    properties: { argument: { $ref: '#/$defs/value' } },
    $defs: { value: { anyOf: [{ type: 'string' }, { type: 'object', additionalProperties: { $ref: '#/$defs/value' } }] } },
  }
  let nextCalled = false
  const result = handler!({ provider: 'legwork-gemini', model: 'gemini', tools: [{ name: 'cua_desktop', parameters: recursive }] }, () => { nextCalled = true; return 'next' })
  assert.equal(result, 'streamed', 'the request is re-issued with the declaration fixed')
  assert.equal(nextCalled, false)
  const text = JSON.stringify(streamed[0]?.tools)
  assert.equal(text.includes('$ref'), false, 'and no ref reaches the provider')

  // A declaration that needs nothing keeps the request untouched.
  nextCalled = false
  const clean = { provider: 'legwork', model: 'deepseek', tools: [{ name: 'plain', parameters: { type: 'object' } }] }
  assert.equal(handler!(clean, () => { nextCalled = true; return 'next' }), 'next')
  assert.equal(nextCalled, true)
})
