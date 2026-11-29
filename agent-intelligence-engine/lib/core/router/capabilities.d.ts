import type { OperationNeeds } from '../types.ts';
/** Normalized model metadata; every field is optional because absence means unknown. */
export interface ModelInfo {
    provider: string;
    model: string;
    inputModalities?: string[];
    contextWindow?: number;
    reasoningEfforts?: string[];
}
/** The subset of DSH's model service the index needs. Kept structural on purpose: the real
 * service lists providers synchronously and answers models per provider asynchronously. */
export interface CapabilitySource {
    listProviders?: () => unknown;
    listModels?: (provider: string) => unknown;
    resolveModelInfo?: (provider: string, model: string) => unknown;
}
/** Parse one adapter or resolver answer without trusting its exact shape. */
export declare function parseModelInfo(value: unknown): ModelInfo | undefined;
/** Provider names from `listProviders()`; accepts names or provider-info records. */
export declare function parseProviders(value: unknown): string[];
/**
 * Capability discovery over the host's model service. Unknown metadata is treated as
 * "not known to be unsupported" (DSH's documented meaning of absent modalities), so a
 * route is never rejected merely because an adapter omits descriptions. Every host call
 * is guarded: a broken adapter degrades discovery, it never throws into the engine.
 */
export declare class CapabilityIndex {
    private source;
    private entries;
    private pending;
    constructor(source?: CapabilitySource);
    private static key;
    get size(): number;
    /** Attach or detach the host's model service; clears cached metadata on a change.
     * Synchronous sources land immediately; asynchronous ones settle in the background. */
    setSource(source?: CapabilitySource): number;
    /** Start discovery and return the number of models known right now. */
    refresh(): number;
    /** Await a complete discovery pass; used by hosts and tests that need it settled. */
    refreshAsync(): Promise<number>;
    /** Resolve once background discovery has settled. */
    whenSettled(): Promise<number>;
    all(): ModelInfo[];
    find(provider: string, model: string): ModelInfo | undefined;
    /** Whether a route is known to fail a hard need. Unknown metadata never rejects. */
    supports(provider: string, model: string, needs: OperationNeeds): {
        ok: boolean;
        reason?: string;
    };
    private track;
    private collect;
    private loadProvider;
    private collectFrom;
    private ingest;
}
