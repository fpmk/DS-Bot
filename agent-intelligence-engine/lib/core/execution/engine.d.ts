import type { AieConfig } from '../config.ts';
import type { MetricsStore } from '../metrics.ts';
import type { RateTable } from '../router/cost.ts';
import type { ModelRouter } from '../router/router.ts';
import type { ExecutionHost, ExecutionOptions, ExecutionReport } from './types.ts';
export interface ExecutionDeps {
    config: AieConfig;
    router: ModelRouter;
    metrics: MetricsStore;
    rates: RateTable;
    host: ExecutionHost;
}
/**
 * Runs a plan one operation at a time (batched operations run together), routes every
 * model call, verifies what code can verify, retries a failed operation with a stronger
 * route and returns one structured report. The host supplies model calls and tools; the
 * engine never imports host code.
 */
export declare class ExecutionEngine {
    private readonly deps;
    constructor(deps: ExecutionDeps);
    run(options: ExecutionOptions): Promise<ExecutionReport>;
    private runOperation;
}
