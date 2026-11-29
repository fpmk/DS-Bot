const MAX_ATTEMPTS = 5_000;
function routeKey(route) {
    return `${route.provider}/${route.model}${route.reasoningEffort === undefined ? '' : `:${route.reasoningEffort}`}`;
}
function median(values) {
    if (values.length === 0)
        return undefined;
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1)
        return sorted[middle];
    const low = sorted[middle - 1] ?? 0;
    const high = sorted[middle] ?? 0;
    return (low + high) / 2;
}
/** In-memory execution ledger. It is deliberately rebuildable and never a source of truth
 * for host state; persistence arrives with the managed execution phase. */
export class MetricsStore {
    attempts = [];
    decisions = 0;
    recordDecision() {
        this.decisions += 1;
    }
    recordAttempt(attempt) {
        this.attempts.push(attempt);
        if (this.attempts.length > MAX_ATTEMPTS)
            this.attempts.splice(0, this.attempts.length - MAX_ATTEMPTS);
    }
    statsFor(route) {
        const key = routeKey(route);
        const rows = this.attempts.filter(attempt => routeKey(attempt.route) === key);
        const successes = rows.filter(attempt => attempt.ok).length;
        const latencies = rows.flatMap(attempt => (attempt.latencyMs === undefined ? [] : [attempt.latencyMs]));
        const costs = rows.flatMap(attempt => (attempt.costUsd === undefined ? [] : [attempt.costUsd]));
        const stats = {
            route,
            attempts: rows.length,
            successes,
            successRate: rows.length === 0 ? 0.5 : (successes + 1) / (rows.length + 2),
        };
        const p50 = median(latencies);
        if (p50 !== undefined)
            stats.p50LatencyMs = p50;
        if (costs.length > 0)
            stats.averageCostUsd = costs.reduce((sum, cost) => sum + cost, 0) / costs.length;
        return stats;
    }
    taskSpend(taskId) {
        const rows = this.attempts.filter(attempt => attempt.taskId === taskId);
        return {
            costUsd: rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
            attempts: rows.length,
            priced: rows.filter(row => row.costUsd !== undefined).length,
        };
    }
    recentAttempts(limit = 20) {
        return this.attempts.slice(-Math.max(1, limit));
    }
    summary() {
        const total = this.attempts.length;
        const successes = this.attempts.filter(attempt => attempt.ok).length;
        const byRoute = new Map();
        for (const attempt of this.attempts) {
            const key = routeKey(attempt.route);
            const rows = byRoute.get(key);
            if (rows === undefined)
                byRoute.set(key, [attempt]);
            else
                rows.push(attempt);
        }
        const byClass = new Map();
        for (const attempt of this.attempts) {
            const rows = byClass.get(attempt.routeClass);
            if (rows === undefined)
                byClass.set(attempt.routeClass, [attempt]);
            else
                rows.push(attempt);
        }
        return {
            attempts: total,
            successes,
            successRate: total === 0 ? 0 : successes / total,
            decisions: this.decisions,
            costUsd: this.attempts.reduce((sum, attempt) => sum + (attempt.costUsd ?? 0), 0),
            pricedAttempts: this.attempts.filter(attempt => attempt.costUsd !== undefined).length,
            byRoute: [...byRoute.values()].map(rows => this.statsFor(rows[0].route)),
            byClass: [...byClass.entries()].map(([routeClass, rows]) => ({
                routeClass,
                attempts: rows.length,
                successRate: rows.length === 0 ? 0 : rows.filter(row => row.ok).length / rows.length,
            })),
        };
    }
    reset() {
        this.attempts = [];
        this.decisions = 0;
    }
}
