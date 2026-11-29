import type { OperationNeeds } from '../types.ts'

/** Normalized model metadata; every field is optional because absence means unknown. */
export interface ModelInfo {
  provider: string
  model: string
  inputModalities?: string[]
  contextWindow?: number
  reasoningEfforts?: string[]
}

/** The subset of DSH's model service the index needs. Kept structural on purpose. */
export interface CapabilitySource {
  listModels?: () => unknown
  resolveModelInfo?: (provider: string, model: string) => unknown
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const list = value.filter((entry): entry is string => typeof entry === 'string')
  return list.length === 0 ? undefined : list
}

function effortIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const ids: string[] = []
  for (const entry of value) {
    if (typeof entry === 'string') ids.push(entry)
    else if (asRecord(entry)?.id !== undefined) ids.push(String(asRecord(entry)?.id))
  }
  return ids.length === 0 ? undefined : ids
}

/** Parse one adapter or resolver answer without trusting its exact shape. */
export function parseModelInfo(value: unknown): ModelInfo | undefined {
  const item = asRecord(value)
  if (item === undefined) return undefined
  const provider = item.provider ?? item.route
  const model = item.id ?? item.model ?? item.name
  if (typeof provider !== 'string' || typeof model !== 'string') return undefined
  const context = asRecord(item.context)
  const reasoning = asRecord(item.reasoning)
  const contextWindow = context?.contextWindow ?? item.contextWindow
  const info: ModelInfo = { provider, model }
  const modalities = stringList(item.inputModalities ?? item.modalities)
  if (modalities !== undefined) info.inputModalities = modalities
  if (typeof contextWindow === 'number' && Number.isFinite(contextWindow)) info.contextWindow = contextWindow
  const efforts = effortIds(reasoning?.efforts ?? item.reasoningEfforts)
  if (efforts !== undefined) info.reasoningEfforts = efforts
  return info
}

/**
 * Capability discovery over the host's model service. Unknown metadata is treated as
 * "not known to be unsupported" (DSH's documented meaning of absent modalities), so a
 * route is never rejected merely because an adapter omits descriptions.
 */
export class CapabilityIndex {
  private source: CapabilitySource | undefined
  private entries = new Map<string, ModelInfo>()

  constructor(source?: CapabilitySource) {
    this.source = source
  }

  /** Attach or detach the host's model service; clears cached metadata on a change. */
  setSource(source?: CapabilitySource): number {
    this.source = source
    this.entries.clear()
    return this.refresh()
  }

  private static key(provider: string, model: string): string {
    return `${provider}\u0000${model}`
  }

  refresh(): number {
    if (this.source?.listModels === undefined) return this.entries.size
    try {
      const listed = this.source.listModels()
      if (!Array.isArray(listed)) return this.entries.size
      const next = new Map<string, ModelInfo>()
      for (const entry of listed) {
        const info = parseModelInfo(entry)
        if (info !== undefined) next.set(CapabilityIndex.key(info.provider, info.model), info)
      }
      this.entries = next
      return next.size
    } catch {
      return this.entries.size
    }
  }

  get size(): number {
    return this.entries.size
  }

  all(): ModelInfo[] {
    return [...this.entries.values()]
  }

  find(provider: string, model: string): ModelInfo | undefined {
    const known = this.entries.get(CapabilityIndex.key(provider, model))
    if (known !== undefined) return known
    if (this.source?.resolveModelInfo === undefined) return undefined
    try {
      const info = parseModelInfo(this.source.resolveModelInfo(provider, model))
      if (info !== undefined) this.entries.set(CapabilityIndex.key(provider, model), info)
      return info
    } catch {
      return undefined
    }
  }

  /** Whether a route is known to fail a hard need. Unknown metadata never rejects. */
  supports(provider: string, model: string, needs: OperationNeeds): { ok: boolean; reason?: string } {
    const info = this.find(provider, model)
    if (info === undefined) return { ok: true }
    if (needs.vision && info.inputModalities !== undefined && !info.inputModalities.includes('image')) {
      return { ok: false, reason: `does not accept image input (modalities: ${info.inputModalities.join(', ')})` }
    }
    if (needs.longContext && info.contextWindow !== undefined && info.contextWindow < 32_000) {
      return { ok: false, reason: `context window ${info.contextWindow} is too small for a long-context operation` }
    }
    return { ok: true }
  }
}
