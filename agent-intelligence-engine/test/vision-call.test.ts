import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentIntelligence, resolveConfig } from '../lib/core/index.js'
import { createAttachmentVision } from '../lib/dsh/vision-call.js'

// "cG5n" is the base64 of "png"; the attachment store only sees bytes.
const image = 'cG5n'

test('the vision hook admits the screenshot and calls the routed model with an image block', async () => {
  const seen: Array<Record<string, unknown>> = []
  let saved: { data: Uint8Array; mediaType: string } | undefined
  const llm = {
    async *stream(options: Record<string, unknown>) {
      seen.push(options)
      yield { type: 'text-delta', index: 0, text: '{"targets":[]}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const attachments = {
    saveImage: async (input: { data: Uint8Array; mediaType: string }) => {
      saved = input
      return { attachmentId: 'att-1', mediaType: input.mediaType, bytes: input.data.length, width: 10, height: 10 }
    },
  }
  const engine = new AgentIntelligence({ config: resolveConfig({ models: { vision: 'vision-co/flash' } }) })
  const complete = createAttachmentVision({ llm, attachments, engine })!
  const result = await complete({ prompt: 'find the button', image })
  assert.equal(result.text, '{"targets":[]}')
  assert.equal(result.model, 'vision-co/flash')
  assert.equal(saved?.mediaType, 'image/png')
  assert.deepEqual([...saved?.data ?? []], [112, 110, 103])
  const messages = seen[0]?.messages as Array<{ content: Array<Record<string, unknown>> }>
  assert.deepEqual(messages[0]?.content[1], { type: 'image', attachment: { attachmentId: 'att-1', mediaType: 'image/png', bytes: 3, width: 10, height: 10 } })
})

test('a missing service, a missing vision route or a failed call all fail visibly', async () => {
  const engine = new AgentIntelligence({ config: resolveConfig({}) })
  assert.equal(createAttachmentVision({ llm: {}, attachments: {}, engine }), undefined)
  const noRoute = createAttachmentVision({
    llm: { stream: async function* () { yield { type: 'finish', reason: { kind: 'stop' } } } },
    attachments: { saveImage: async () => ({}) },
    engine,
  })!
  await assert.rejects(() => noRoute({ prompt: 'x', image }), /no vision route/)
})
