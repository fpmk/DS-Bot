import { estimateCost } from "../router/cost.js";
import { planTask } from "./planner.js";
class StepFailure extends Error {
    failureClass;
    constructor(failureClass, message) {
        super(message);
        this.name = 'StepFailure';
        this.failureClass = failureClass;
    }
}
function classifyFailure(error) {
    if (error instanceof StepFailure)
        return error.failureClass;
    const message = error instanceof Error ? error.message : String(error);
    if (/abort|timeout|timed out|deadline/i.test(message))
        return 'timeout';
    if (/tool/i.test(message))
        return 'tool';
    if (/assert|expected/i.test(message))
        return 'assertion';
    return 'unknown';
}
function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}
function groupOperations(operations) {
    const groups = [];
    for (const operation of operations) {
        const previous = groups.at(-1);
        if (previous !== undefined && operation.batch !== undefined && previous[0]?.batch === operation.batch)
            previous.push(operation);
        else
            groups.push([operation]);
    }
    return groups;
}
/**
 * Runs a plan one operation at a time (batched operations run together), routes every
 * model call, verifies what code can verify, retries a failed operation with a stronger
 * route and returns one structured report. The host supplies model calls and tools; the
 * engine never imports host code.
 */
export class ExecutionEngine {
    deps;
    constructor(deps) {
        this.deps = deps;
    }
    async run(options) {
        const { config } = this.deps;
        const now = this.deps.host.now ?? Date.now;
        const plan = options.plan ?? planTask(options.objective);
        const taskId = options.taskId ?? `task-${Math.random().toString(36).slice(2, 10)}`;
        const startedAt = now();
        const state = { results: {}, texts: {} };
        const steps = [];
        const failures = [];
        let costUsd = 0;
        let llmCalls = 0;
        let escalations = 0;
        const exceeded = () => {
            const { maxCostUsdPerTask, maxLlmCallsPerTask } = config.limits;
            if (maxCostUsdPerTask !== undefined && costUsd >= maxCostUsdPerTask)
                return `cost budget reached (${costUsd.toFixed(4)} USD)`;
            if (maxLlmCallsPerTask !== undefined && llmCalls >= maxLlmCallsPerTask)
                return `call budget reached (${llmCalls} calls)`;
            return undefined;
        };
        for (const group of groupOperations(plan.operations)) {
            const budget = exceeded();
            if (budget !== undefined) {
                failures.push({ step: group[0]?.id ?? 'plan', class: 'budget', message: budget });
                for (const operation of group) {
                    steps.push({
                        id: operation.id,
                        kind: operation.kind,
                        description: operation.description,
                        ok: false,
                        attempts: 0,
                        durationMs: 0,
                        failure: { class: 'budget', message: budget },
                    });
                }
                break;
            }
            const reports = await Promise.all(group.map(operation => this.runOperation(operation, {
                taskId,
                now,
                state,
                ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
                onEscalated: () => { escalations += 1; },
                onLlmCall: () => { llmCalls += 1; },
                onCost: cost => { costUsd += cost; },
            })));
            for (const report of reports) {
                steps.push(report);
                options.onStep?.(report);
                if (!report.ok)
                    failures.push({ step: report.id, class: report.failure?.class ?? 'unknown', message: report.failure?.message ?? 'failed' });
            }
            // A failed operation stops the plan: later steps assume its output exists.
            if (reports.some(report => !report.ok))
                break;
        }
        const finishedAt = now();
        return {
            version: 1,
            taskId,
            objective: plan.objective,
            ok: failures.length === 0,
            startedAt: new Date(startedAt).toISOString(),
            finishedAt: new Date(finishedAt).toISOString(),
            durationMs: finishedAt - startedAt,
            steps,
            costUsd: Math.round(costUsd * 1e6) / 1e6,
            llmCalls,
            escalations,
            failures,
        };
    }
    async runOperation(operation, context) {
        const { router, rates, host } = this.deps;
        const started = context.now();
        const maxRetries = operation.retries ?? context.maxRetries ?? 1;
        let decision;
        let attempts = 0;
        let lastError;
        while (attempts <= maxRetries) {
            attempts += 1;
            try {
                if (operation.kind === 'llm') {
                    if (decision === undefined) {
                        decision = router.route({
                            text: operation.prompt ?? operation.description,
                            ...(operation.category === undefined ? {} : { category: operation.category }),
                            ...(operation.routeClass === undefined ? {} : { routeClass: operation.routeClass }),
                            taskId: context.taskId,
                        });
                    }
                    if (decision.route === null || decision.route === undefined) {
                        throw new StepFailure('model', decision.reason);
                    }
                    if (host.complete === undefined)
                        throw new StepFailure('host', 'the host provides no model call');
                    const attemptStarted = context.now();
                    const result = await host.complete({
                        prompt: operation.prompt ?? operation.description,
                        route: decision.route,
                        taskId: context.taskId,
                    });
                    const latencyMs = context.now() - attemptStarted;
                    const cost = estimateCost(rates.find(decision.route.provider, decision.route.model), result.usage ?? {}) ?? 0;
                    context.onLlmCall();
                    context.onCost(cost);
                    context.state.texts[operation.id] = result.text;
                    context.state.results[operation.id] = result.text;
                    router.recordAttempt({
                        at: new Date(context.now()).toISOString(),
                        taskId: context.taskId,
                        route: decision.route,
                        routeClass: decision.routeClass,
                        category: decision.category,
                        ok: true,
                        latencyMs,
                        ...(result.usage === undefined ? {} : { usage: result.usage }),
                        ...(cost === 0 ? {} : { costUsd: cost }),
                    });
                    return {
                        id: operation.id,
                        kind: operation.kind,
                        description: operation.description,
                        ok: true,
                        attempts,
                        durationMs: context.now() - started,
                        route: decision.route,
                        output: result.text.slice(0, 500),
                        ...(cost === 0 ? {} : { costUsd: cost }),
                    };
                }
                if (operation.kind === 'assert') {
                    if (operation.check === undefined)
                        throw new StepFailure('assertion', 'the assertion has no check');
                    const checked = operation.check(context.state);
                    if (!checked.ok)
                        throw new StepFailure('assertion', checked.detail ?? 'the assertion failed');
                    return {
                        id: operation.id,
                        kind: operation.kind,
                        description: operation.description,
                        ok: true,
                        attempts,
                        durationMs: context.now() - started,
                        ...(checked.detail === undefined ? {} : { detail: checked.detail }),
                    };
                }
                if (operation.kind === 'wait') {
                    const waitMs = Math.max(0, operation.waitMs ?? 0);
                    if (waitMs > 0)
                        await (host.sleep ?? (async (ms) => { await new Promise(resolve => setTimeout(resolve, ms)); }))(waitMs);
                    return {
                        id: operation.id,
                        kind: operation.kind,
                        description: operation.description,
                        ok: true,
                        attempts,
                        durationMs: context.now() - started,
                    };
                }
                if (host.callTool === undefined)
                    throw new StepFailure('tool', 'the host provides no tool call');
                const value = await host.callTool(operation.tool?.name ?? '', operation.tool?.args ?? {});
                context.state.results[operation.id] = value;
                return {
                    id: operation.id,
                    kind: operation.kind,
                    description: operation.description,
                    ok: true,
                    attempts,
                    durationMs: context.now() - started,
                };
            }
            catch (error) {
                lastError = error;
                const failureClass = classifyFailure(error);
                if (operation.kind === 'llm' && decision?.route !== null && decision?.route !== undefined) {
                    router.recordAttempt({
                        at: new Date(context.now()).toISOString(),
                        taskId: context.taskId,
                        route: decision.route,
                        routeClass: decision.routeClass,
                        category: decision.category,
                        ok: false,
                        failureCode: failureClass.toUpperCase(),
                    });
                    const next = router.escalate({
                        text: operation.prompt ?? operation.description,
                        ...(operation.category === undefined ? {} : { category: operation.category }),
                        taskId: context.taskId,
                    }, decision, failureClass.toUpperCase());
                    if (next?.route != null) {
                        decision = next;
                        context.onEscalated();
                    }
                }
                if (attempts <= maxRetries) {
                    const backoff = 10 * attempts;
                    await (host.sleep ?? (async (ms) => { await new Promise(resolve => setTimeout(resolve, ms)); }))(backoff);
                    continue;
                }
            }
        }
        return {
            id: operation.id,
            kind: operation.kind,
            description: operation.description,
            ok: false,
            attempts,
            durationMs: context.now() - started,
            ...(decision?.route == null ? {} : { route: decision.route }),
            failure: { class: classifyFailure(lastError), message: messageOf(lastError) },
        };
    }
}
