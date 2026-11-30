import type { AieConfig } from './config.ts';
import { HealthTracker } from './health.ts';
import { Logger } from './logger.ts';
import { MetricsStore } from './metrics.ts';
import type { CapabilitySource } from './router/capabilities.ts';
import { CapabilityIndex } from './router/capabilities.ts';
import type { DerivedRoutes } from './router/derive.ts';
import { RateTable } from './router/cost.ts';
import { ModelRouter } from './router/router.ts';
import type { RouteOptions } from './router/router.ts';
import type { ConfigStore } from '../config/index.ts';
import type { ExecutionHost, ExecutionOptions, ExecutionReport } from './execution/index.ts';
import type { AttemptRecord, Classification, EngineHealth, IntegrationMode, InternalCallPurpose, MetricsSummary, Operation, OperationCategory, RouteClass, RouteDecision, RouteTarget, TaskAccounting, Usage } from './types.ts';
export interface ModelSelectable {
    model?: {
        select(selection: {
            provider: string;
            model: string;
            reasoningEffort?: string;
        }): unknown;
    };
}
export interface AgentLookup {
    get?(id: string): unknown;
    list?(): unknown[];
}
export interface ServiceOptions {
    config?: unknown;
    logger?: Logger;
    llm?: CapabilitySource;
    now?: () => number;
}
export interface AttemptInput {
    route: RouteTarget;
    routeClass: RouteClass;
    category: OperationCategory;
    ok: boolean;
    taskId?: string;
    agentId?: string;
    failureCode?: string;
    latencyMs?: number;
    usage?: Usage;
    at?: string;
}
export interface BudgetReport {
    taskId: string;
    costUsd: number;
    attempts: number;
    pricedAttempts: number;
    maxCostUsdPerTask?: number;
    maxLlmCallsPerTask?: number;
    exhausted: boolean;
}
/**
 * Route classes the plugin uses for the model calls it makes for itself.
 *
 * A turn is routed once, at its boundary. Everything the plugin does *inside* a turn is
 * not the turn: UI-test planning, vision locating and every execution step are internal
 * calls, and they run on these classes whatever the turn's route happens to be. Planning
 * a user-visible turn (`decision`/`reasoning`) is the one thing that keeps its route.
 */
export declare const INTERNAL_ROUTE_CLASS: Readonly<Record<InternalCallPurpose, RouteClass>>;
/** The purposes that belong to a turn rather than to an internal call. */
export type TurnLevelPurpose = 'decision' | 'reasoning';
/**
 * Fold an execution report into the accounting a report needs: wall time, model calls,
 * and the route each call used. The report already carries the per-step data; this is the
 * one shape a user can check without reading the steps.
 */
export declare function accountingOf(report: ExecutionReport): TaskAccounting;
/** The same accounting, built from the ledger's attempt records for one task. */
export declare function accountingFromAttempts(taskId: string, attempts: AttemptRecord[]): TaskAccounting;
export declare class AgentIntelligence {
    private current;
    readonly metrics: MetricsStore;
    readonly capabilities: CapabilityIndex;
    private currentRates;
    private currentRouter;
    readonly health: HealthTracker;
    private readonly logger;
    private agents;
    private derived;
    private host;
    private configStore;
    get config(): AieConfig;
    get rates(): RateTable;
    get router(): ModelRouter;
    constructor(options?: ServiceOptions);
    get mode(): IntegrationMode;
    /** Apply a runtime configuration patch (mode, routes, pricing, limits, routing). The
     * patch is validated as a whole before anything changes, so a bad edit is rejected. */
    reconfigure(patch: Record<string, unknown>): AieConfig;
    /** Attach or detach the host model service without rebuilding the engine. */
    useLlm(source: CapabilitySource | undefined): void;
    useAgents(source: AgentLookup | undefined): void;
    attachConfigStore(store: ConfigStore | undefined): void;
    /** Persist the editable subset of a runtime configuration patch. */
    persistConfig(patch: Record<string, unknown>): Promise<boolean>;
    /** Apply a stored patch found at boot; an invalid one is reported and skipped. */
    loadPersistedConfig(): Promise<boolean>;
    /** Supply or replace the hooks the execution engine calls (model calls, tools). */
    useHost(host: ExecutionHost): void;
    /**
     * Plan with the decision route when the host can call a model, then run the plan: the
     * plan itself is data, so a bad answer simply falls back to the deterministic plan.
     */
    private planExecution;
    /**
     * Route one model call the plugin makes for itself.
     *
     * The turn's route is irrelevant here: a QA plan step, a vision locate or an execution
     * step runs on the class `INTERNAL_ROUTE_CLASS` names, so a long turn cannot make its
     * own sub-calls expensive, and an internal failure escalates inside its own class
     * instead of dragging the turn with it.
     */
    routeInternal(purpose: InternalCallPurpose, operation?: Operation): RouteDecision;
    /**
     * The router the execution engine sees. Every step it runs is an internal call, so its
     * route is forced to `fast`, and its failure path retries on `economy` — a cheap retry,
     * not another strong turn.
     */
    private internalRouter;
    /** Run one plan: route operations, verify what code can verify, recover, report. */
    execute(options: ExecutionOptions): Promise<ExecutionReport>;
    /** Re-discover models after the host reports a catalog change. */
    refreshCapabilities(): void;
    noteDsBot(attached: boolean): void;
    classify(operation: Operation): Classification;
    route(operation: Operation, options?: RouteOptions): RouteDecision;
    /** The next decision after a failure, or null when the ladder is exhausted. */
    escalate(operation: Operation, decision: RouteDecision, failureCode?: string): RouteDecision | null;
    /** Apply a decision to a live agent. The caller must do this between steps; changing a
     * route after a step has begun is rejected by the host loop. */
    applyToAgent(agent: ModelSelectable, decision: RouteDecision): Promise<{
        applied: boolean;
        reason?: string;
    }>;
    /** Find a live agent by id when the host's agents service is attached. */
    findAgent(agentId: string): unknown;
    recordAttempt(input: AttemptInput): AttemptRecord;
    budget(taskId: string): BudgetReport;
    status(): {
        mode: IntegrationMode;
        health: EngineHealth;
        models: AieConfig['models'];
        derived: DerivedRoutes;
        /** Distinct `provider/model` routes the configuration names, even before discovery. */
        routesConfigured: RouteTarget[];
        breakers: ReturnType<ModelRouter['openBreakers']>;
        metrics: MetricsSummary;
    };
    summary(limit?: number): {
        metrics: MetricsSummary;
        recent: AttemptRecord[];
    };
    dispose(): void;
}
