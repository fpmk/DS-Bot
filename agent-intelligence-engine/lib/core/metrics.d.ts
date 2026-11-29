import type { AttemptRecord, MetricsSummary, RouteStats, RouteTarget } from './types.ts';
/** In-memory execution ledger. It is deliberately rebuildable and never a source of truth
 * for host state; persistence arrives with the managed execution phase. */
export declare class MetricsStore {
    private attempts;
    private decisions;
    recordDecision(): void;
    recordAttempt(attempt: AttemptRecord): void;
    statsFor(route: RouteTarget): RouteStats;
    taskSpend(taskId: string): {
        costUsd: number;
        attempts: number;
        priced: number;
    };
    recentAttempts(limit?: number): AttemptRecord[];
    summary(): MetricsSummary;
    reset(): void;
}
