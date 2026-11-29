import type { IntegrationMode, LogLevel, PricingCard, RouteClass, RouteTarget } from './types.ts';
export interface FeatureFlags {
    modelRouting: boolean;
    browserIntelligence: boolean;
    visualRecognition: boolean;
    autonomousTesting: boolean;
    recovery: boolean;
}
export interface RoutingWeights {
    success: number;
    cost: number;
    latency: number;
}
export interface RoutingSettings {
    /** Apply routing to live turns. Ignored in passive mode, which never touches a turn. */
    autoRoute: boolean;
    maxEscalationsPerTask: number;
    breakerFailureThreshold: number;
    breakerCooldownMs: number;
    weights: RoutingWeights;
}
export interface EngineLimits {
    maxConcurrentTasks: number;
    maxCostUsdPerTask?: number;
    maxLlmCallsPerTask?: number;
}
export interface AieConfig {
    mode: IntegrationMode;
    models: Partial<Record<RouteClass, string | RouteTarget>>;
    modelAliases: Record<string, RouteTarget>;
    features: FeatureFlags;
    routing: RoutingSettings;
    pricing: PricingCard[];
    limits: EngineLimits;
    logLevel: LogLevel;
}
export declare const DEFAULT_CONFIG: AieConfig;
/** Validate a raw plugin config and fill in defaults. Throws AieError('INVALID_CONFIG'). */
export declare function resolveConfig(raw?: unknown): AieConfig;
/**
 * Turn a configured model value into a concrete route. A string is either an alias
 * name or a `provider/model` pair; anything unresolved returns a reason instead of
 * throwing, so a wrong route degrades to "no route" rather than breaking a turn.
 */
export declare function resolveModelValue(value: string | RouteTarget | undefined, modelAliases: Record<string, RouteTarget>): {
    target?: RouteTarget;
    reason?: string;
};
