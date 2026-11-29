import { AIE_API_VERSION, AIE_VERSION } from "./version.js";
/** Tracks the capabilities the engine actually found at runtime. No health check hook
 * exists in the DSH plugin contract, so this is reported on demand instead. */
export class HealthTracker {
    mode;
    capabilities = { llm: false, agents: false, dsBot: false, pricingCards: 0 };
    modelsKnown = 0;
    breakersOpen = 0;
    lastError;
    constructor(mode) {
        this.mode = mode;
    }
    noteMode(mode) {
        this.mode = mode;
    }
    noteCapabilities(patch) {
        this.capabilities = { ...this.capabilities, ...patch };
    }
    noteModels(count) {
        this.modelsKnown = count;
    }
    noteBreakers(count) {
        this.breakersOpen = count;
    }
    noteError(error) {
        this.lastError = error instanceof Error ? error.message : String(error);
    }
    clearError() {
        this.lastError = undefined;
    }
    report() {
        const degraded = !this.capabilities.llm || this.breakersOpen > 0;
        return {
            state: this.lastError !== undefined ? 'failed' : degraded ? 'degraded' : 'ok',
            mode: this.mode,
            version: AIE_VERSION,
            apiVersion: AIE_API_VERSION,
            capabilities: { ...this.capabilities },
            modelsKnown: this.modelsKnown,
            breakersOpen: this.breakersOpen,
            ...(this.lastError === undefined ? {} : { lastError: this.lastError }),
            checkedAt: new Date().toISOString(),
        };
    }
}
