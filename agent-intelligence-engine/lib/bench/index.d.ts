import type { RouteTarget } from '../core/types.ts';
export interface BenchWorkflow {
    id: string;
    objective: string;
    /** How hard the task is to get right; a model succeeds at or above this quality. */
    difficulty: number;
}
export interface BenchModel {
    route: RouteTarget;
    /** Simulated latency of one model call. */
    latencyMs: number;
    /** Simulated cost of one model call. */
    costUsd: number;
    /** Simulated quality of the model's answer, 0–1. */
    quality: number;
}
export interface BenchStrategy {
    id: string;
    label: string;
    /** Which model serves one workflow; undefined means the strategy has no route. */
    routeFor: (workflow: BenchWorkflow) => RouteTarget | null;
}
export interface BenchStrategyResult {
    strategyId: string;
    label: string;
    workflows: number;
    calls: number;
    successes: number;
    successRate: number;
    latencyMs: number;
    costUsd: number;
    /** Cost per successfully completed workflow; undefined when nothing succeeded. */
    costPerSuccess?: number;
    unserved: number;
}
export interface BenchmarkOptions {
    workflows: BenchWorkflow[];
    models: BenchModel[];
    strategies: BenchStrategy[];
}
/**
 * Compare routing strategies on the same simulated workload. The model of the cost is
 * deliberately simple — this compares decisions, not providers — and every number is
 * derived from the declared model cards, so a run is deterministic and repeatable.
 */
export declare function runBenchmark(options: BenchmarkOptions): BenchStrategyResult[];
/** A strategy that always uses one route. */
export declare function fixedStrategy(id: string, label: string, route: RouteTarget): BenchStrategy;
/** A strategy that delegates the decision, exactly as the engine applies a route. */
export declare function delegatedStrategy(id: string, label: string, routeFor: (workflow: BenchWorkflow) => RouteTarget | null): BenchStrategy;
