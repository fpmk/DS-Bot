function sameRoute(a, b) {
    return a.provider === b.provider && a.model === b.model && a.reasoningEffort === b.reasoningEffort;
}
/**
 * Compare routing strategies on the same simulated workload. The model of the cost is
 * deliberately simple — this compares decisions, not providers — and every number is
 * derived from the declared model cards, so a run is deterministic and repeatable.
 */
export function runBenchmark(options) {
    return options.strategies.map(strategy => {
        let calls = 0;
        let successes = 0;
        let latencyMs = 0;
        let costUsd = 0;
        let unserved = 0;
        for (const workflow of options.workflows) {
            const route = strategy.routeFor(workflow);
            const model = route === null ? undefined : options.models.find(entry => sameRoute(entry.route, route));
            if (model === undefined) {
                unserved += 1;
                continue;
            }
            calls += 1;
            latencyMs += model.latencyMs;
            costUsd += model.costUsd;
            if (model.quality >= workflow.difficulty)
                successes += 1;
        }
        const total = Math.max(1, options.workflows.length);
        return {
            strategyId: strategy.id,
            label: strategy.label,
            workflows: options.workflows.length,
            calls,
            successes,
            successRate: Math.round((successes / total) * 1e4) / 1e4,
            latencyMs,
            costUsd: Math.round(costUsd * 1e6) / 1e6,
            ...(successes === 0 ? {} : { costPerSuccess: Math.round((costUsd / successes) * 1e6) / 1e6 }),
            unserved,
        };
    });
}
/** A strategy that always uses one route. */
export function fixedStrategy(id, label, route) {
    return { id, label, routeFor: () => route };
}
/** A strategy that delegates the decision, exactly as the engine applies a route. */
export function delegatedStrategy(id, label, routeFor) {
    return { id, label, routeFor };
}
