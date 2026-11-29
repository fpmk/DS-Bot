import type { ExecutionHost } from '../core/execution/index.ts'
import type { Usage } from '../core/types.ts'

interface LlmLike {
  stream?(options: Record<string, unknown>): AsyncIterable<unknown>
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
}

function usageOf(value: unknown): Usage | undefined {
  const usage = record(value)
  if (usage === undefined) return undefined
  const pick = (key: string): number | undefined => (typeof usage[key] === 'number' ? (usage[key] as number) : undefined)
  const result: Usage = {
    ...(pick('inputTokens') === undefined ? {} : { inputTokens: pick('inputTokens') }),
    ...(pick('cachedInputTokens') === undefined ? {} : { cachedInputTokens: pick('cachedInputTokens') }),
    ...(pick('outputTokens') === undefined ? {} : { outputTokens: pick('outputTokens') }),
  }
  return Object.keys(result).length === 0 ? undefined : result
}

/**
 * Turn the host's model service into the engine's `complete` hook: one routed call,
 * text collected from deltas, usage from the usage chunk. Errors become thrown failures
 * so the execution engine can classify and retry them.
 */
export function createModelCall(llm: unknown): ExecutionHost['complete'] | undefined {
  const service = llm as LlmLike | undefined
  const stream = service?.stream
  if (typeof stream !== 'function') return undefined
  return async ({ prompt, route }) => {
    const chunks = stream.call(service, {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    })
    let text = ''
    let usage: Usage | undefined
    for await (const raw of chunks as AsyncIterable<unknown>) {
      const chunk = record(raw)
      const type = chunk?.type
      if (type === 'text-delta' && typeof chunk?.text === 'string') {
        text += chunk.text
        continue
      }
      if (type === 'usage') {
        usage = usageOf(chunk?.usage) ?? usage
        continue
      }
      if (type === 'finish') {
        const reason = record(chunk?.reason)
        if (reason?.kind === 'error' || reason?.type === 'error') {
          const failure = record(reason.failure)
          const message = typeof failure?.message === 'string' ? failure.message : 'the model call failed'
          throw new Error(message)
        }
      }
    }
    return { text, ...(usage === undefined ? {} : { usage }) }
  }
}
