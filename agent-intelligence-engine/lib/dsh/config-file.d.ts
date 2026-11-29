import type { ConfigIo } from '../config/index.ts';
/** File-backed store under the DSH home, beside the engine's other data. */
export declare function createFileConfigIo(path: string): ConfigIo;
export declare function dshHome(): string | undefined;
