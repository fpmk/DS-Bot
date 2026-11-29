import type { OperationNeeds } from '../types.ts'

/** Normalized model metadata; every field is optional because absence means unknown. */
export interface ModelInfo {
  provider: string
  model: string
  inputModalities?: string[]
  contextWindow?: number
  reasoningEfforts?: string[]
}

/** The subset of DSH's model service the index needs. Kept structural on purpose: the real
 * service lists providers synchronously and answers models per provider asynchronously. */
export interface CapabilitySource {
  listProviders?: () => unknown
  listModels?: (provider: string) => unknown
  resolveModelInfo?: (provider: string, model: string) => unknown
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return value !== null && typeof value === 'object' && typeof (value as { then?: unknown }).then === 'function'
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

/** Provider names from `listProviders()`; accepts names or provider-info records. */
export function parseProviders(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names: string[] = []
  for (const entry of value) {
    if (typeof entry === 'string') names.push(entry)
    else {
      const item = asRecord(entry)
      const name = item?.provider ?? item?.name ?? item?.id
      if (typeof name === 'string') names.push(name)
    }
  }
  return [...new Set(names)]
}

/**
 * Capability discovery over the host's model service. Unknown metadata is treated as
 * "not known to be unsupported" (DSH's documented meaning of absent modalities), so a
 * route is never rejected merely because an adapter omits descriptions. Every host call
 * is guarded: a broken adapter degrades discovery, it never throws into the engine.
 */
export class CapabilityIndex {
  private source: CapabilitySource | undefined
  private entries = new Map<string, ModelInfo>()
  private pending: Array<Promise<unknown>> = []

  constructor(source?: CapabilitySource) {
    this.source = source
  }

  private static key(provider: string, model: string): string {
    return `${provider}\u0000${model}`
  }

  get size(): number {
    return this.entries.size
  }

  /** Attach or detach the host's model service; clears cached metadata on a change.
   * Synchronous sources land immediately; asynchronous ones settle in the background. */
  setSource(source?: CapabilitySource): number {
    this.source = source
    this.entries.clear()
    this.pending = []
    return this.refresh()
  }

  /** Start discovery and return the number of models known right now. */
  refresh(): number {
    const source = this.source
    if (source === undefined || source.listProviders === undefined) return this.entries.size
    try {
      const providers = source.listProviders()
      if (isThenable(providers)) {
        this.track(this.collect(providers))
        return this.entries.size
      }
      this.collectFrom(parseProviders(providers))
      return this.entries.size
    } catch {
      return this.entries.size
    }
  }

  /** Await a complete discovery pass; used by hosts and tests that need it settled. */
  async refreshAsync(): Promise<number> {
    const source = this.source
    if (source === undefined || source.listProviders === undefined) return this.entries.size
    try {
      const providers = await Promise.resolve(source.listProviders())
      for (const provider of parseProviders(providers)) await this.loadProvider(provider)
    } catch {
      // Keep whatever was discovered before the failure.
    }
    return this.entries.size
  }

  /** Resolve once background discovery has settled. */
  whenSettled(): Promise<number> {
    return Promise.all(this.pending).then(() => this.entries.size, () => this.entries.size)
  }

  all(): ModelInfo[] {
    return [...this.entries.values()]
  }

  find(provider: string, model: string): ModelInfo | undefined {
    return this.entries.get(CapabilityIndex.key(provider, model))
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

  private track(promise: Promise<unknown>): void {
    this.pending.push(promise)
    void promise.finally(() => {
      this.pending = this.pending.filter(entry => entry !== promise)
    })
  }

  private collect(providers: PromiseLike<unknown>): Promise<void> {
    const run = (async () => {
      for (const provider of parseProviders(await providers)) await this.loadProvider(provider)
    })().catch(() => {})
    this.track(run)
    return run
  }

  private async loadProvider(provider: string): Promise<void> {
    try {
      const listed = await Promise.resolve(this.source?.listModels?.(provider))
      if (Array.isArray(listed)) this.ingest(listed)
    } catch {
      // One provider failing must not hide the others.
    }
  }

  private collectFrom(providers: string[]): void {
    for (const provider of providers) {
      try {
        const listed = this.source?.listModels?.(provider)
        if (Array.isArray(listed)) this.ingest(listed)
        else if (isThenable(listed)) {
          this.track(Promise.resolve(listed).then(entries => {
            if (Array.isArray(entries)) this.ingest(entries)
          }).catch(() => {}))
        }
      } catch {
        // Same rule: a throwing adapter loses only its own entries.
      }
    }
  }

  private ingest(listed: unknown[]): void {
    for (const entry of listed) {
      const info = parseModelInfo(entry)
      if (info !== undefined) this.entries.set(CapabilityIndex.key(info.provider, info.model), info)
    }
  }
}
