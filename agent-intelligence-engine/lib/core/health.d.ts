import type { EngineHealth, IntegrationMode } from './types.ts';
/** Tracks the capabilities the engine actually found at runtime. No health check hook
 * exists in the DSH plugin contract, so this is reported on demand instead. */
export declare class HealthTracker {
    private mode;
    private capabilities;
    private modelsKnown;
    private breakersOpen;
    private lastError;
    constructor(mode: IntegrationMode);
    noteMode(mode: IntegrationMode): void;
    noteCapabilities(patch: Partial<typeof this.capabilities>): void;
    noteModels(count: number): void;
    noteBreakers(count: number): void;
    noteError(error: unknown): void;
    clearError(): void;
    report(): EngineHealth;
}
