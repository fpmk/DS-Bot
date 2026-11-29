import type { EngineHealth, IntegrationMode } from './types.ts'
import { AIE_API_VERSION, AIE_VERSION } from './version.ts'

/** Tracks the capabilities the engine actually found at runtime. No health check hook
 * exists in the DSH plugin contract, so this is reported on demand instead. */
export class HealthTracker {
  private mode: IntegrationMode
  private capabilities = { llm: false, agents: false, dsBot: false, pricingCards: 0 }
  private modelsKnown = 0
  private breakersOpen = 0
  private lastError: string | undefined

  constructor(mode: IntegrationMode) {
    this.mode = mode
  }

  noteMode(mode: IntegrationMode): void {
    this.mode = mode
  }

  noteCapabilities(patch: Partial<typeof this.capabilities>): void {
    this.capabilities = { ...this.capabilities, ...patch }
  }

  noteModels(count: number): void {
    this.modelsKnown = count
  }

  noteBreakers(count: number): void {
    this.breakersOpen = count
  }

  noteError(error: unknown): void {
    this.lastError = error instanceof Error ? error.message : String(error)
  }

  clearError(): void {
    this.lastError = undefined
  }

  report(): EngineHealth {
    const degraded = !this.capabilities.llm || this.breakersOpen > 0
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
    }
  }
}
