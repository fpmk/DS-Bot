import type { AgentIntelligence } from '../core/service.ts'
import type { VisionComplete } from '../vision/types.ts'

interface LlmLike {
  stream?(options: Record<string, unknown>): AsyncIterable<unknown>
}

interface AttachmentsLike {
  saveImage?(input: { data: Uint8Array; mediaType: 'image/png'; name?: string }): Promise<unknown>
}

function bytesFromBase64(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Build the vision hook from DSH itself: the screenshot is admitted to the attachment
 * store, then one routed model call carries it as an image block. Returns undefined when
 * the host lacks either service, so hybrid vision simply stays off instead of half-working.
 */
export function createAttachmentVision(options: {
  llm: unknown
  attachments: unknown
  engine: AgentIntelligence
}): VisionComplete | undefined {
  const llm = options.llm as LlmLike | undefined
  const attachments = options.attachments as AttachmentsLike | undefined
  const stream = llm?.stream
  const saveImage = attachments?.saveImage
  if (typeof stream !== 'function' || typeof saveImage !== 'function') return undefined
  return async ({ prompt, image }) => {
    const decision = options.engine.route({ text: prompt.slice(0, 500), vision: true })
    if (decision.route === null) throw new Error(`no vision route: ${decision.reason}`)
    const attachment = await saveImage.call(attachments, { data: bytesFromBase64(image), mediaType: 'image/png', name: 'AIE screenshot' })
    const chunks = stream.call(llm, {
      provider: decision.route.provider,
      model: decision.route.model,
      ...(decision.route.reasoningEffort === undefined ? {} : { reasoningEffort: decision.route.reasoningEffort }),
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image', attachment },
        ],
      }],
    })
    let text = ''
    for await (const raw of chunks as AsyncIterable<unknown>) {
      const chunk = raw as { type?: string; text?: string; reason?: { kind?: string } }
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'finish' && chunk.reason?.kind === 'error') throw new Error('the vision call failed')
    }
    return { text, model: `${decision.route.provider}/${decision.route.model}` }
  }
}
