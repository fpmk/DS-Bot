// Discovery has to survive the real service's shape: providers listed synchronously,
// models listed per provider (asynchronously), and any adapter allowed to fail.
import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentIntelligence, CapabilityIndex, parseProviders } from '../lib/core/index.js'

test('providers are read from names or provider records', () => {
  assert.deepEqual(parseProviders(['a', 'b', 'a']), ['a', 'b'])
  assert.deepEqual(parseProviders([{ provider: 'c' }, { name: 'd' }, { id: 'e' }]), ['c', 'd', 'e'])
  assert.deepEqual(parseProviders(undefined), [])
})

test('asynchronous provider discovery settles in the background', async () => {
  const index = new CapabilityIndex({
    listProviders: async () => ['p'],
    listModels: async (provider: string) => (provider === 'p' ? [{ provider: 'p', id: 'm', inputModalities: ['text', 'image'] }] : []),
  })
  index.refresh()
  assert.equal(await index.whenSettled(), 1)
  assert.deepEqual(index.find('p', 'm')?.inputModalities, ['text', 'image'])
})

test('a failing adapter loses only its own entries', async () => {
  const index = new CapabilityIndex({
    listProviders: () => ['good', 'bad'],
    listModels: (provider: string) => {
      if (provider === 'bad') throw new Error('adapter exploded')
      return [{ provider, id: 'm' }]
    },
  })
  index.refresh()
  assert.equal(index.size, 1)
  assert.ok(index.find('good', 'm'))
})

test('a model service that throws on discovery cannot break attachment', () => {
  const engine = new AgentIntelligence({ config: {}, logger: undefined })
  assert.doesNotThrow(() => engine.useLlm({ listProviders: () => { throw new Error('no adapter') } }))
  assert.equal(engine.status().health.capabilities.llm, true)
  assert.equal(engine.status().health.modelsKnown, 0)
})

test('a throwing models-updated refresh is contained', () => {
  const engine = new AgentIntelligence({ config: {} })
  engine.useLlm({ listProviders: () => { throw new Error('broken') } })
  assert.doesNotThrow(() => engine.refreshCapabilities())
})
