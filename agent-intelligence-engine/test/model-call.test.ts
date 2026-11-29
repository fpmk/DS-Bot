import assert from 'node:assert/strict'
import test from 'node:test'
import { createModelCall } from '../lib/dsh/model-call.js'

const route = { provider: 'alpha', model: 'fast' }

test('one streamed call collects text, usage and the explicit effort', async () => {
  const seen: Array<Record<string, unknown>> = []
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'text-delta', index: 0, text: 'hello ' }
      yield { type: 'text-delta', index: 0, text: 'world' }
      yield { type: 'usage', usage: { inputTokens: 12, cachedInputTokens: 4, outputTokens: 3 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const complete = createModelCall(llm)!
  const result = await complete({ prompt: 'hi', route: { ...route, reasoningEffort: 'high' }, taskId: 't' })
  assert.equal(result.text, 'hello world')
  assert.deepEqual(result.usage, { inputTokens: 12, cachedInputTokens: 4, outputTokens: 3 })
  assert.equal(seen[0]?.provider, 'alpha')
  assert.equal(seen[0]?.reasoningEffort, 'high')
})

test('an error finish becomes a thrown failure the engine can retry', async () => {
  const llm = {
    async *stream() {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'rate limited' } } }
    },
  }
  const complete = createModelCall(llm)!
  await assert.rejects(() => complete({ prompt: 'hi', route, taskId: 't' }), /rate limited/)
})

test('a service without stream yields no hook', () => {
  assert.equal(createModelCall({}), undefined)
  assert.equal(createModelCall(undefined), undefined)
})
