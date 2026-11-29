import assert from 'node:assert/strict'
import test from 'node:test'
import { ConfigStore, configPathFor, mutablePatch } from '../lib/core/index.js'
import { AgentIntelligence } from '../lib/core/index.js'

function memoryIo(initial?: string) {
  let text = initial
  return {
    io: {
      read: async () => text,
      write: async (next: string) => { text = next },
    },
    text: () => text,
  }
}

test('a saved patch round-trips and keeps only editable keys', async () => {
  const memory = memoryIo()
  const store = new ConfigStore(memory.io)
  await store.save({ mode: 'assisted', models: { fast: 'a/b' }, unknown: true })
  const loaded = await store.load()
  assert.deepEqual(loaded, { mode: 'assisted', models: { fast: 'a/b' } })
  assert.match(memory.text() ?? '', /"version": 1/)
  assert.match(memory.text() ?? '', /updatedAt/)
})

test('a missing, empty or malformed file means no stored patch', async () => {
  assert.equal(await new ConfigStore(memoryIo(undefined).io).load(), undefined)
  assert.equal(await new ConfigStore(memoryIo('').io).load(), undefined)
  assert.equal(await new ConfigStore(memoryIo('{not json').io).load(), undefined)
  assert.equal(await new ConfigStore(memoryIo('{"version":2,"patch":{"mode":"assisted"}}').io).load(), undefined)
  assert.equal(await new ConfigStore({ read: async () => { throw new Error('denied') }, write: async () => {} }).load(), undefined)
})

test('only mutable keys are stored', () => {
  assert.deepEqual(mutablePatch({ mode: 'managed', logLevel: 'debug', pricing: [] }), { mode: 'managed', pricing: [] })
})

test('the config path lives under the DSH home', () => {
  assert.equal(configPathFor('/home/user/.dsh'), '/home/user/.dsh/aie/config.json')
  assert.equal(configPathFor(undefined), undefined)
})

test('a stored patch is applied at boot and an invalid one is ignored', async () => {
  const memory = memoryIo('{"version":1,"patch":{"mode":"managed"}}')
  const engine = new AgentIntelligence({ config: {} })
  engine.attachConfigStore(new ConfigStore(memory.io))
  assert.equal(await engine.loadPersistedConfig(), true)
  assert.equal(engine.mode, 'managed')

  const broken = memoryIo('{"version":1,"patch":{"mode":"turbo"}}')
  const second = new AgentIntelligence({ config: {} })
  second.attachConfigStore(new ConfigStore(broken.io))
  assert.equal(await second.loadPersistedConfig(), false)
  assert.equal(second.mode, 'passive')
})
