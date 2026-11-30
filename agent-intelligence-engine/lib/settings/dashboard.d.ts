import type { AieConfig } from '../core/config.ts';
import type { RouteClass, RouteTarget } from '../core/types.ts';
import type { AttemptRecord, EngineHealth, MetricsSummary } from '../core/types.ts';
export interface DashboardInput {
    mode: AieConfig['mode'];
    health: EngineHealth;
    models: AieConfig['models'];
    derived: Partial<Record<RouteClass, RouteTarget>>;
    /** Distinct `provider/model` routes the configuration names, discovery or not. */
    routesConfigured?: RouteTarget[];
    breakers: unknown[];
    metrics: MetricsSummary;
    recent: AttemptRecord[];
}
/**
 * The read-only answer to "is the engine doing anything?" — one card with the mode, the
 * routes in effect, the counters and the last turns. Every number here is measured; an
 * empty card says why it is empty instead of looking healthy.
 */
export declare function buildDashboardView(input: DashboardInput): Record<string, unknown>;
export declare function dashboardPayload(input: DashboardInput): Record<string, unknown>;
