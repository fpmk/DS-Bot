// The engine keeps `types: []` so it compiles without Node typings. These two modules and
// the process environment are all the DSH entry uses; declare just that surface.
declare module 'node:fs/promises' {
  export function mkdir(path: string, options: { recursive: true }): Promise<unknown>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>
}
declare module 'node:path' {
  export function dirname(path: string): string
}
declare const process: { env: Record<string, string | undefined> }
