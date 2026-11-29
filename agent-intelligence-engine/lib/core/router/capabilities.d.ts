import type { OperationNeeds } from '../types.ts';
/** Normalized model metadata; every field is optional because absence means unknown. */
export interface ModelInfo {
    provider: string;
    model: string;
    inputModalities?: string[];
    contextWindow?: number;
    reasoningEfforts?: string[];
}
/** The subset of DSH's model service the index needs. Kept structural on purpose. */
export interface CapabilitySource {
    listModels?: () => unknown;
    resolveModelInfo?: (provider: string, model: string) => unknown;
}
/** Parse one adapter or resolver answer without trusting its exact shape. */
export declare function parseModelInfo(value: unknown): ModelInfo | undefined;
/**
 * Capability discovery over the host's model service. Unknown metadata is treated as
 * "not known to be unsupported" (DSH's documented meaning of absent modalities), so a
 * route is never rejected merely because an adapter omits descriptions.
 */
export declare class CapabilityIndex {
    private source;
    private entries;
    constructor(source?: CapabilitySource);
    /** Attach or detach the host's model service; clears cached metadata on a change. */
    setSource(source?: CapabilitySource): number;
    private static key;
    refresh(): number;
    get size(): number;
    all(): ModelInfo[];
    find(provider: string, model: string): ModelInfo | undefined;
    /** Whether a route is known to fail a hard need. Unknown metadata never rejects. */
    supports(provider: string, model: string, needs: OperationNeeds): {
        ok: boolean;
        reason?: string;
    };
}
