import type { AieConfig } from '../config.ts';
import type { MetricsStore } from '../metrics.ts';
import type { CandidateScore, OperationNeeds, RouteClass, RouteTarget } from '../types.ts';
import type { CapabilityIndex } from './capabilities.ts';
import type { RateTable } from './cost.ts';
export interface PolicyDeps {
    config: AieConfig;
    capabilities: CapabilityIndex;
    metrics: MetricsStore;
    rates: RateTable;
    /** Routes derived from the host catalog, used when the config names none. */
    derived?: () => Partial<Record<RouteClass, RouteTarget>>;
    breakerOpen?: (route: RouteTarget) => boolean;
}
export interface CandidateSet {
    candidates: CandidateScore[];
    notes: string[];
}
/**
 * Build the scored candidate list for one route class. Preference order, capability
 * filters and observed outcomes decide the order; the reason for every rejection is
 * kept so a decision can be explained instead of guessed.
 */
export declare class RoutingPolicy {
    private readonly deps;
    constructor(deps: PolicyDeps);
    candidates(routeClass: RouteClass, needs: OperationNeeds, exclude?: RouteTarget[]): CandidateSet;
}
