export type IntegrationMode = 'passive' | 'assisted' | 'managed';
export type RouteClass = 'default' | 'fast' | 'economy' | 'reasoning' | 'vision' | 'decision';
export type OperationCategory = 'chat' | 'extraction' | 'navigation' | 'browser' | 'dom' | 'vision' | 'planning' | 'debugging' | 'recovery' | 'verification' | 'testing' | 'unknown';
export type Complexity = 'trivial' | 'simple' | 'moderate' | 'complex';
export type LogLevel = 'silent' | 'error' | 'warn' | 'info' | 'debug';
/** One concrete model route: what to pass to the host's model-selection API. */
export interface RouteTarget {
    provider: string;
    model: string;
    reasoningEffort?: string;
}
/** What the caller knows about the operation before it runs. */
export interface Operation {
    text?: string;
    /** Caller-supplied category; skips the heuristic classifier when set. */
    category?: OperationCategory;
    /** Caller-supplied need override. */
    vision?: boolean;
    tools?: boolean;
    longContext?: boolean;
    /** Force a route class, for callers that already know what they need. */
    routeClass?: RouteClass;
    taskId?: string;
    agentId?: string;
    step?: number;
    /** Consecutive failures already observed for this task. */
    priorFailures?: number;
}
export interface OperationNeeds {
    vision: boolean;
    tools: boolean;
    longContext: boolean;
}
export interface Classification {
    category: OperationCategory;
    complexity: Complexity;
    needs: OperationNeeds;
    confidence: number;
    signals: string[];
}
export interface CandidateScore {
    route: RouteTarget;
    score: number;
    reasons: string[];
    rejected?: string;
}
export interface RouteDecision {
    /** ISO timestamp of the decision. */
    decidedAt: string;
    taskId?: string;
    agentId?: string;
    category: OperationCategory;
    routeClass: RouteClass;
    route: RouteTarget | null;
    confidence: number;
    reason: string;
    signals: string[];
    candidates: CandidateScore[];
    escalations: number;
    estimatedCostUsd?: number;
}
export interface Usage {
    inputTokens?: number;
    cachedInputTokens?: number;
    outputTokens?: number;
}
/**
 * One model call the plugin makes for itself, named by what it is for. The class is
 * fixed per purpose so an internal call never rides the turn's route: a long turn is
 * routed once at its boundary, and everything the plugin does inside it runs on the
 * class its own purpose deserves.
 */
export type InternalCallPurpose = 'ui-test-plan' | 'vision-locate' | 'vision-analyze' | 'vision-recheck' | 'execution-step' | 'cheap-retry';
/** One routed model call, as accounting records it. */
export interface ModelCallRecord {
    /** The plan step or internal purpose this call served. */
    step: string;
    route: RouteTarget;
    routeClass?: RouteClass;
    durationMs: number;
}
/**
 * What one task actually spent, in the units a person can check: wall time, the number
 * of model calls, and the route each of those calls used. A report without these cannot
 * answer "what did this QA run cost".
 */
export interface TaskAccounting {
    taskId: string;
    /** Wall-clock milliseconds from the first call to the last one. */
    wallMs: number;
    modelCalls: number;
    routes: ModelCallRecord[];
}
/** A configurable price list entry. Prices are per million tokens in `currency`. */
export interface PricingCard {
    provider: string;
    model: string;
    inputPerMillion: number;
    cachedInputPerMillion?: number;
    outputPerMillion: number;
    currency?: string;
    updatedAt?: string;
    source?: string;
}
export interface AttemptRecord {
    at: string;
    taskId?: string;
    agentId?: string;
    route: RouteTarget;
    routeClass: RouteClass;
    category: OperationCategory;
    ok: boolean;
    failureCode?: string;
    latencyMs?: number;
    usage?: Usage;
    costUsd?: number;
}
export interface RouteStats {
    route: RouteTarget;
    attempts: number;
    successes: number;
    successRate: number;
    /** Median observed latency, when any attempt reported one. */
    p50LatencyMs?: number;
    averageCostUsd?: number;
}
export interface MetricsSummary {
    attempts: number;
    successes: number;
    successRate: number;
    decisions: number;
    costUsd: number;
    pricedAttempts: number;
    byRoute: RouteStats[];
    byClass: Array<{
        routeClass: RouteClass;
        attempts: number;
        successRate: number;
    }>;
}
export interface EngineHealth {
    state: 'ok' | 'degraded' | 'failed';
    mode: IntegrationMode;
    version: string;
    apiVersion: number;
    capabilities: {
        llm: boolean;
        agents: boolean;
        dsBot: boolean;
        pricingCards: number;
    };
    modelsKnown: number;
    breakersOpen: number;
    lastError?: string;
    checkedAt: string;
}
