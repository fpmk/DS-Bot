import type { AieConfig } from '../config.ts';
import type { MetricsStore } from '../metrics.ts';
import type { AttemptRecord, Operation, RouteClass, RouteDecision, RouteTarget } from '../types.ts';
import type { CapabilityIndex } from './capabilities.ts';
import type { RateTable } from './cost.ts';
export interface RouterDeps {
    config: AieConfig;
    capabilities: CapabilityIndex;
    metrics: MetricsStore;
    rates: RateTable;
    derived?: () => Partial<Record<RouteClass, RouteTarget>>;
    now?: () => number;
}
export interface RouteOptions {
    routeClass?: RouteClass;
    exclude?: RouteTarget[];
    escalations?: number;
}
/**
 * Selects the model route for one operation. It is pure with respect to the host: it
 * returns a decision and never changes a session itself; applying a decision is the
 * caller's job, at a step boundary the host allows.
 */
export declare class ModelRouter {
    private readonly deps;
    private readonly policy;
    private readonly breakers;
    constructor(deps: RouterDeps);
    private now;
    breakerOpen(route: RouteTarget): boolean;
    openBreakers(): Array<{
        route: string;
        failures: number;
        openUntil: string;
    }>;
    route(operation: Operation, options?: RouteOptions): RouteDecision;
    /**
     * Build the next decision after a failed attempt. Returns null when the ladder is
     * exhausted, so a caller can stop instead of spending more money on the same class.
     */
    escalate(operation: Operation, decision: RouteDecision, failureCode?: string): RouteDecision | null;
    recordAttempt(attempt: AttemptRecord): void;
}
