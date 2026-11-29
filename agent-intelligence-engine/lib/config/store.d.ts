export interface ConfigIo {
    read(): Promise<string | undefined>;
    write(text: string): Promise<void>;
}
/** Fields a user may change at runtime; everything else belongs to the deployment config. */
export declare const MUTABLE_CONFIG_KEYS: readonly ["mode", "models", "modelAliases", "features", "routing", "limits", "pricing"];
export declare function mutablePatch(input: Record<string, unknown>): Record<string, unknown>;
export declare function configPathFor(home: string | undefined): string | undefined;
/**
 * Persistence for runtime configuration edits. Reading never throws: a missing,
 * unreadable or stale file just means "no stored patch".
 */
export declare class ConfigStore {
    private readonly io;
    constructor(io: ConfigIo);
    load(): Promise<Record<string, unknown> | undefined>;
    save(patch: Record<string, unknown>): Promise<void>;
}
