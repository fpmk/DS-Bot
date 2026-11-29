import type { ExecutionReport } from '../core/execution/types.ts';
export interface SubTask {
    id: string;
    objective: string;
    /** Optional per-task cost budget in USD. */
    maxCostUsd?: number;
}
export interface TaskOutcome {
    id: string;
    ok: boolean;
    report?: ExecutionReport;
    error?: string;
    durationMs: number;
}
export interface OrchestrationReport {
    version: 1;
    ok: boolean;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    concurrency: number;
    results: TaskOutcome[];
    succeeded: number;
    failed: number;
    costUsd: number;
    llmCalls: number;
}
export interface OrchestratorOptions {
    concurrency?: number;
    /** One isolated execution per task; the orchestrator never shares a mutable engine. */
    execute: (task: SubTask) => Promise<ExecutionReport>;
}
/**
 * Runs independent subtasks with bounded concurrency and isolated failures: one task
 * failing never cancels another, and the result aggregates what each one cost.
 */
export declare class TaskOrchestrator {
    private readonly options;
    constructor(options: OrchestratorOptions);
    run(tasks: SubTask[]): Promise<OrchestrationReport>;
}
