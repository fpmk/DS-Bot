import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ConfigIo } from '../config/index.ts'

/** File-backed store under the DSH home, beside the engine's other data. */
export function createFileConfigIo(path: string): ConfigIo {
  return {
    async read(): Promise<string | undefined> {
      try {
        return await readFile(path, 'utf8')
      } catch {
        return undefined
      }
    },
    async write(text: string): Promise<void> {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, text, 'utf8')
    },
  }
}

export function dshHome(): string | undefined {
  return typeof process === 'object' && process !== null ? process.env.DSH_HOME : undefined
}
