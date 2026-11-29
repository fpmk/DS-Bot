import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
/** File-backed store under the DSH home, beside the engine's other data. */
export function createFileConfigIo(path) {
    return {
        async read() {
            try {
                return await readFile(path, 'utf8');
            }
            catch {
                return undefined;
            }
        },
        async write(text) {
            await mkdir(dirname(path), { recursive: true });
            await writeFile(path, text, 'utf8');
        },
    };
}
export function dshHome() {
    return typeof process === 'object' && process !== null ? process.env.DSH_HOME : undefined;
}
