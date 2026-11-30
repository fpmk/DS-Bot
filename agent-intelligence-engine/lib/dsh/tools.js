import { accountingFromAttempts, accountingOf } from "../core/service.js";
import { settingsViewPayload } from "../settings/view.js";
import { dashboardPayload } from "../settings/dashboard.js";
const CATEGORIES = [
    'chat', 'extraction', 'navigation', 'browser', 'dom', 'vision',
    'planning', 'debugging', 'recovery', 'verification', 'testing', 'unknown',
];
const CLASSES = ['default', 'fast', 'economy', 'reasoning', 'vision', 'decision'];
function json(value) {
    return JSON.stringify(value, null, 2);
}
// Every tool returns one JSON string; the output contract renders it as text. A presenter
// card can be added later without changing what callers return.
const TEXT_OUTPUT = {
    schema: { type: 'string' },
    render: (_args, value) => [{ type: 'text', text: String(value) }],
};
function stringArg(args, key) {
    const value = args[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}
function operationFromArgs(args) {
    const operation = {};
    const objective = stringArg(args, 'objective');
    if (objective !== undefined)
        operation.text = objective;
    const category = stringArg(args, 'category');
    if (category !== undefined && CATEGORIES.includes(category))
        operation.category = category;
    const routeClass = stringArg(args, 'routeClass');
    if (routeClass !== undefined && CLASSES.includes(routeClass))
        operation.routeClass = routeClass;
    if (typeof args.vision === 'boolean')
        operation.vision = args.vision;
    if (typeof args.tools === 'boolean')
        operation.tools = args.tools;
    const agentId = stringArg(args, 'agentId');
    if (agentId !== undefined)
        operation.agentId = agentId;
    const taskId = stringArg(args, 'taskId');
    if (taskId !== undefined)
        operation.taskId = taskId;
    return operation;
}
/** The passive surface: read the engine, preview or explicitly apply a route. Nothing here
 * changes a turn on its own. */
export function createTools(engine) {
    return [
        {
            name: 'aie_status',
            description: 'Report the Agent Intelligence Engine state: integration mode, health, configured model routes, open circuit breakers and execution metrics.',
            parameters: { type: 'object', properties: {}, additionalProperties: false },
            output: TEXT_OUTPUT,
            execute: async () => json(engine.status()),
        },
        {
            name: 'aie_route',
            description: 'Choose or preview the model route for one operation. With apply=true and agentId, the decision is applied to that agent for its next step; applying is only valid between steps.',
            parameters: {
                type: 'object',
                properties: {
                    objective: { type: 'string', description: 'What the operation is about, in plain words.' },
                    category: { type: 'string', enum: CATEGORIES, description: 'Operation category, when the caller already knows it.' },
                    routeClass: { type: 'string', enum: CLASSES, description: 'Force a route class instead of letting the classifier choose.' },
                    vision: { type: 'boolean', description: 'The operation needs a model that accepts images.' },
                    tools: { type: 'boolean', description: 'The operation needs tool calling.' },
                    agentId: { type: 'string', description: 'Target agent for apply=true.' },
                    taskId: { type: 'string', description: 'Task id used for budgets and metrics.' },
                    apply: { type: 'boolean', description: 'Apply the decision to agentId instead of only returning it.' },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args) => {
                const operation = operationFromArgs(args);
                const decision = engine.route(operation);
                if (args.apply !== true)
                    return json(decision);
                const agentId = stringArg(args, 'agentId');
                if (agentId === undefined)
                    return json({ applied: false, reason: 'apply=true needs agentId', decision });
                const agent = engine.findAgent(agentId);
                if (agent === undefined)
                    return json({ applied: false, reason: `no live agent ${agentId}`, decision });
                const applied = await engine.applyToAgent(agent, decision);
                return json({ ...applied, decision });
            },
        },
        {
            name: 'aie_execute',
            description: 'Run a task through the execution engine: plan with the decision route (one extra model call), route each internal call on its own class, verify, recover, and return a structured report with wall time, model calls and the route of each call.',
            parameters: {
                type: 'object',
                properties: {
                    objective: { type: 'string', description: 'The task to accomplish, in plain words.' },
                    taskId: { type: 'string', description: 'Task id used for budgets and metrics.' },
                    maxRetries: { type: 'integer', minimum: 0, maximum: 5, description: 'Retries per operation before the plan fails.' },
                },
                required: ['objective'],
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args) => {
                const objective = stringArg(args, 'objective');
                if (objective === undefined)
                    return json({ ok: false, error: 'objective is required' });
                const taskId = stringArg(args, 'taskId');
                const maxRetries = typeof args.maxRetries === 'number' ? Math.min(5, Math.max(0, Math.trunc(args.maxRetries))) : undefined;
                const report = await engine.execute({
                    objective,
                    ...(taskId === undefined ? {} : { taskId }),
                    ...(maxRetries === undefined ? {} : { maxRetries }),
                });
                // Wall time, model calls and the route of each call travel with the report, so a
                // caller can price a QA run without reading the steps.
                return json({ ...report, accounting: accountingOf(report) });
            },
        },
        {
            name: 'aie_dashboard',
            description: 'Show the live Agent Intelligence Engine dashboard in the chat: mode, the route in effect per class, completed turns, route decisions, success rate, estimated cost, open breakers and the last routed turns. Read-only, no configuration change.',
            parameters: { type: 'object', properties: {}, additionalProperties: false },
            output: TEXT_OUTPUT,
            execute: async () => {
                const status = engine.status();
                const { metrics, recent } = engine.summary(20);
                return json(dashboardPayload({
                    mode: status.mode,
                    health: status.health,
                    models: status.models,
                    derived: status.derived,
                    breakers: status.breakers,
                    metrics,
                    recent,
                    routesConfigured: status.routesConfigured,
                }));
            },
        },
        {
            name: 'aie_settings_view',
            description: 'Build the interactive settings card for the Agent Intelligence Engine. Return the JSON to the user flow: call show_view with its show_view payload (await_reply true), then apply the submitted values with aie_config using the mapping.',
            parameters: {},
            output: TEXT_OUTPUT,
            execute: async () => {
                const models = engine.capabilities.all();
                return json(settingsViewPayload(engine.config, { models }));
            },
        },
        {
            name: 'aie_config',
            description: 'Read or change the engine configuration at runtime: mode, route classes, routing, limits and prices. Changes last for this process unless a settings page persists them.',
            parameters: {
                type: 'object',
                properties: {
                    mode: { type: 'string', enum: ['passive', 'assisted', 'managed'] },
                    autoRoute: { type: 'boolean', description: 'Route live turns outside passive mode.' },
                    models: { type: 'object', description: 'Route class → "provider/model", alias or {provider, model, reasoningEffort?}.' },
                    routing: { type: 'object', description: 'maxEscalationsPerTask, breakerFailureThreshold, breakerCooldownMs, weights.' },
                    limits: { type: 'object', description: 'maxConcurrentTasks, maxCostUsdPerTask, maxLlmCallsPerTask.' },
                    pricing: { type: 'array', description: 'Price cards: provider, model, inputPerMillion, outputPerMillion.' },
                    readOnly: { type: 'boolean', description: 'Only return the effective configuration.' },
                    persist: { type: 'boolean', description: 'Store the change for later boots (DSH home).' },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args) => {
                const effective = (config) => ({
                    mode: config.mode,
                    models: config.models,
                    routing: config.routing,
                    limits: config.limits,
                    pricing: config.pricing.length,
                });
                if (args.readOnly === true)
                    return json(effective(engine.config));
                const patch = {};
                for (const key of ['mode', 'autoRoute', 'models', 'routing', 'limits', 'pricing']) {
                    if (args[key] === undefined)
                        continue;
                    if (key === 'autoRoute')
                        patch.routing = { ...patch.routing, autoRoute: args.autoRoute };
                    else
                        patch[key] = args[key];
                }
                if (Object.keys(patch).length === 0)
                    return json(effective(engine.config));
                try {
                    const next = engine.reconfigure(patch);
                    const persisted = args.persist === true ? await engine.persistConfig(patch) : false;
                    return json({ ...effective(next), updated: true, persisted });
                }
                catch (error) {
                    return json({ updated: false, error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
        {
            name: 'aie_metrics',
            description: 'Read execution metrics: attempts, success rate, cost estimate, per-route and per-class breakdown, and per-task spend when taskId is given.',
            parameters: {
                type: 'object',
                properties: {
                    taskId: { type: 'string', description: 'Limit the report to one task budget.' },
                    limit: { type: 'integer', minimum: 1, maximum: 200, description: 'How many recent attempts to include.' },
                },
                additionalProperties: false,
            },
            output: TEXT_OUTPUT,
            execute: async (args) => {
                const limit = typeof args.limit === 'number' ? Math.min(200, Math.max(1, Math.trunc(args.limit))) : 20;
                const taskId = stringArg(args, 'taskId');
                return json({
                    ...engine.summary(limit),
                    ...(taskId === undefined
                        ? {}
                        : {
                            budget: engine.budget(taskId),
                            // The ledger knows calls and latency per task; a task report has the exact
                            // wall time, this is the same shape from what was recorded.
                            accounting: accountingFromAttempts(taskId, engine.metrics.recentAttempts(200)),
                        }),
                });
            },
        },
    ];
}
