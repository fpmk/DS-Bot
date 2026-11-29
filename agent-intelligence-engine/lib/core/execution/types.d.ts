import type { OperationCategory, RouteClass, RouteTarget, Usage } from '../types.ts';
export type FailureClass = 'model' | 'timeout' | 'assertion' | 'tool' | 'host' | 'budget' | 'unknown';
export interface ExecutionHost {
    /** One routed model call. The host owns the wire; the engine owns the route. */
    complete?(request: {
        prompt: string;
        route: RouteTarget;
        taskId: string;
    }): Promise<{
        text: string;
        usage?: Usage;
    }>;
    callTool?(name: string, args: Record<string, unknown>): Promise<unknown>;
    sleep?(ms: number): Promise<void>;
    now?(): number;
}
export interface PlanOperation {
    id: string;
    kind: 'llm' | 'assert' | 'wait' | 'tool';
    description: string;
    category?: OperationCategory;
    routeClass?: RouteClass;
    /** `llm`: the instruction for the model. */
    prompt?: string;
    /** `assert`: a deterministic check. Never an LLM judgement. */
    check?: (state: ExecutionState) => {
        ok: boolean;
        detail?: string;
    };
    /** `tool`: the host tool to call. */
    tool?: {
        name: string;
        args?: Record<string, unknown>;
    };
    /** `wait`: milliseconds to wait. */
    waitMs?: number;
    /** Consecutive operations sharing a batch id run concurrently. */
    batch?: string;
    /** Per-operation retries, over the engine default. */
    retries?: number;
}
export interface ExecutionPlan {
    version: 1;
    objective: string;
    operations: PlanOperation[];
}
/** Outputs of earlier steps, available to later assertions. */
export interface ExecutionState {
    results: Record<string, unknown>;
    texts: Record<string, string>;
}
export interface StepReport {
    id: string;
    kind: PlanOperation['kind'];
    description: string;
    ok: boolean;
    attempts: number;
    durationMs: number;
    route?: RouteTarget;
    output?: string;
    detail?: string;
    costUsd?: number;
    failure?: {
        class: FailureClass;
        message: string;
    };
}
export interface ExecutionReport {
    version: 1;
    taskId: string;
    objective: string;
    ok: boolean;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    steps: StepReport[];
    costUsd: number;
    llmCalls: number;
    escalations: number;
    failures: Array<{
        step: string;
        class: FailureClass;
        message: string;
    }>;
}
export interface ExecutionOptions {
    objective: string;
    taskId?: string;
    plan?: ExecutionPlan;
    maxRetries?: number;
    /** Called after every step so a monitor can follow a long task. */
    onStep?: (report: StepReport) => void;
}
