export interface ConfigIo {
  read(): Promise<string | undefined>
  write(text: string): Promise<void>
}

interface StoredDocument {
  version: 1
  patch: Record<string, unknown>
  updatedAt: string
}

/** Fields a user may change at runtime; everything else belongs to the deployment config. */
export const MUTABLE_CONFIG_KEYS = ['mode', 'models', 'modelAliases', 'features', 'routing', 'limits', 'pricing'] as const

export function mutablePatch(input: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const key of MUTABLE_CONFIG_KEYS) {
    if (input[key] !== undefined) patch[key] = input[key]
  }
  return patch
}

export function configPathFor(home: string | undefined): string | undefined {
  return home === undefined || home === '' ? undefined : `${home}/aie/config.json`
}

/**
 * Persistence for runtime configuration edits. Reading never throws: a missing,
 * unreadable or stale file just means "no stored patch".
 */
export class ConfigStore {
  private readonly io: ConfigIo

  constructor(io: ConfigIo) {
    this.io = io
  }

  async load(): Promise<Record<string, unknown> | undefined> {
    let text: string | undefined
    try {
      text = await this.io.read()
    } catch {
      return undefined
    }
    if (text === undefined || text.trim() === '') return undefined
    try {
      const parsed = JSON.parse(text) as Partial<StoredDocument>
      if (parsed.version !== 1 || parsed.patch === null || typeof parsed.patch !== 'object' || Array.isArray(parsed.patch)) return undefined
      return mutablePatch(parsed.patch)
    } catch {
      return undefined
    }
  }

  async save(patch: Record<string, unknown>): Promise<void> {
    const document: StoredDocument = { version: 1, patch: mutablePatch(patch), updatedAt: new Date().toISOString() }
    await this.io.write(`${JSON.stringify(document, null, 2)}\n`)
  }
}
