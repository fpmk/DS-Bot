/** Fields a user may change at runtime; everything else belongs to the deployment config. */
export const MUTABLE_CONFIG_KEYS = ['mode', 'models', 'modelAliases', 'features', 'routing', 'limits', 'pricing'];
export function mutablePatch(input) {
    const patch = {};
    for (const key of MUTABLE_CONFIG_KEYS) {
        if (input[key] !== undefined)
            patch[key] = input[key];
    }
    return patch;
}
export function configPathFor(home) {
    return home === undefined || home === '' ? undefined : `${home}/aie/config.json`;
}
/**
 * Persistence for runtime configuration edits. Reading never throws: a missing,
 * unreadable or stale file just means "no stored patch".
 */
export class ConfigStore {
    io;
    constructor(io) {
        this.io = io;
    }
    async load() {
        let text;
        try {
            text = await this.io.read();
        }
        catch {
            return undefined;
        }
        if (text === undefined || text.trim() === '')
            return undefined;
        try {
            const parsed = JSON.parse(text);
            if (parsed.version !== 1 || parsed.patch === null || typeof parsed.patch !== 'object' || Array.isArray(parsed.patch))
                return undefined;
            return mutablePatch(parsed.patch);
        }
        catch {
            return undefined;
        }
    }
    async save(patch) {
        const document = { version: 1, patch: mutablePatch(patch), updatedAt: new Date().toISOString() };
        await this.io.write(`${JSON.stringify(document, null, 2)}\n`);
    }
}
