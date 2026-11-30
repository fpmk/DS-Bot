import { performAction } from "../browser/actions.js";
import { locateWithVision } from "../browser/hybrid.js";
import { conditionFromJson, measureSpecFromJson, targetFromJson } from "../browser/conditions.js";
import { flowFromJson, runFlow } from "../browser/flow.js";
import { collectDiagnostics, evaluateMeasurements } from "../browser/measure.js";
import { openPlaywrightSession } from "../browser/playwright.js";
import { accessibleSummary } from "../browser/resolve.js";
import { runUiTest } from "../testing/ui.js";
import { checkCondition, verifyCondition } from "../browser/verify.js";
export const BROWSER_PROVIDER_ID = 'aie:browser';
export const BROWSER_TOOL_PREFIX = 'aie_browser_';
function textArg(args, key) {
    const value = args[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}
function numberArg(args, key) {
    return typeof args[key] === 'number' && Number.isFinite(args[key]) ? args[key] : undefined;
}
function targetFrom(args) {
    return targetFromJson(args);
}
/** A condition is data so a model can request it; arbitrary code never crosses the tool boundary. */
export function conditionFrom(value) {
    return conditionFromJson(value);
}
function summarize(snapshot) {
    return {
        url: snapshot.url,
        title: snapshot.title,
        viewport: snapshot.viewport,
        dialogs: snapshot.dialogs,
        elements: snapshot.elements.slice(0, 80).map(element => ({
            ref: element.ref,
            role: element.role,
            name: element.name,
            bbox: element.bbox,
            inViewport: element.inViewport,
            enabled: element.enabled,
            ...(element.obstructedBy === undefined ? {} : { obstructedBy: element.obstructedBy }),
        })),
        more: Math.max(0, snapshot.elements.length - 80),
        summary: accessibleSummary(snapshot),
    };
}
/** Vision is optional: without it every action stays DOM-first, unchanged. */
export function createBrowserTools(vision) {
    return [
        {
            name: 'aie_browser_open',
            description: 'Open a URL in the Bot browser and return a structured snapshot of the page.',
            parameters: { url: { type: 'string', required: true, description: 'The URL to open.' } },
            needsBrowser: true,
            execute: async (args, env) => {
                const url = textArg(args, 'url');
                if (url === undefined)
                    return JSON.stringify({ error: 'url is required' });
                await env.session.goto(url);
                return JSON.stringify(await env.session.snapshot().then(summarize));
            },
        },
        {
            name: 'aie_browser_snapshot',
            description: 'Return a structured snapshot of the current page: elements with refs, roles, names, boxes, visibility and obstruction.',
            parameters: {},
            needsBrowser: true,
            execute: async (_args, env) => JSON.stringify(summarize(await env.session.snapshot())),
        },
        {
            name: 'aie_browser_act',
            description: 'Perform one verified browser action through the intelligence layer: DOM-first targeting, scroll into view, obstruction check, post-action verification and one re-observed retry.',
            parameters: {
                action: { type: 'string', required: true, enum: ['click', 'type', 'press', 'scroll'], description: 'What to do.' },
                ref: { type: 'string', description: 'Element ref from the latest snapshot.' },
                role: { type: 'string', description: 'Element role, used with name.' },
                name: { type: 'string', description: 'Accessible name or visible text.' },
                text: { type: 'string', description: 'Text to type, for action=type.' },
                key: { type: 'string', description: 'Key to press, for action=press.' },
                submit: { type: 'boolean', description: 'Submit after typing (presses Enter).' },
                x: { type: 'number', description: 'Point click X, in CSS pixels from the viewport.' },
                y: { type: 'number', description: 'Point click Y, in CSS pixels from the viewport.' },
                expect: { type: 'json', description: 'Condition to verify after the action: {kind:"url"|"text"|"element", ...}.' },
                timeoutMs: { type: 'integer', description: 'Verification timeout in milliseconds (0–30000).' },
                retries: { type: 'integer', description: 'Extra attempts after the first (0–3).' },
            },
            needsBrowser: true,
            execute: async (args, env) => {
                const action = textArg(args, 'action');
                if (action !== 'click' && action !== 'type' && action !== 'press' && action !== 'scroll') {
                    return JSON.stringify({ ok: false, error: 'action must be click, type, press or scroll' });
                }
                const condition = conditionFrom(args.expect);
                const target = targetFrom(args);
                const text = textArg(args, 'text');
                const key = textArg(args, 'key');
                const options = {
                    ...(condition === undefined ? {} : { verify: condition }),
                    ...(numberArg(args, 'timeoutMs') === undefined ? {} : { timeoutMs: numberArg(args, 'timeoutMs') }),
                    ...(numberArg(args, 'retries') === undefined ? {} : { retries: numberArg(args, 'retries') }),
                };
                const request = {
                    action: action,
                    ...(Object.keys(target).length === 0 ? {} : { target }),
                    ...(text === undefined ? {} : { text }),
                    ...(args.submit === true ? { submit: true } : {}),
                    ...(key === undefined ? {} : { key }),
                };
                let result = await performAction(env.session, request, options);
                let strategy = 'dom';
                // DOM could not resolve a named target: ask vision for a point, then act and verify it.
                const wanted = textArg(args, 'name') ?? textArg(args, 'text');
                if (!result.ok && vision !== undefined && action === 'click' && wanted !== undefined
                    && (result.failure?.class === 'not-found' || result.failure?.class === 'ambiguous')) {
                    try {
                        const located = await locateWithVision(env.session, wanted, vision);
                        if (located !== undefined) {
                            result = await performAction(env.session, {
                                action: 'click',
                                target: { x: located.location.x, y: located.location.y },
                            }, options);
                            strategy = 'hybrid';
                        }
                    }
                    catch {
                        // Vision failure leaves the DOM diagnosis in place.
                    }
                }
                return JSON.stringify({
                    ...result,
                    strategy,
                    resolution: result.resolution === undefined
                        ? undefined
                        : { reason: result.resolution.reason, candidates: result.resolution.candidates.map(candidate => candidate.ref) },
                });
            },
        },
        {
            name: 'aie_browser_test',
            description: 'Run a planned UI test in this browser: optionally one declarative flow (open, act, wait, assert, shot, viewport), then verify each check in code, read the measurements each check declares, capture evidence and classify the first failure.',
            parameters: {
                objective: { type: 'string', description: 'What the test proves. Defaults to a flow description when steps are given.' },
                baseUrl: { type: 'string', description: 'Open this URL before the checks.' },
                steps: {
                    type: 'array',
                    items: { type: 'json' },
                    description: 'One flow executed in the same call, in order: {op:"open",url} | {op:"act",action:"click"|"type"|"press"|"scroll",target?,text?,key?,dy?,submit?} | {op:"wait",condition,timeoutMs?} | {op:"assert",condition,measurements?,timeoutMs?} | {op:"shot",fullPage?} | {op:"viewport",width,height}.',
                },
                checks: {
                    type: 'array',
                    items: { type: 'json' },
                    description: 'Checks to verify: {description, condition:{kind:"url"|"text"|"element"|"attribute"|"style"|"geometry"|"equal"|"scroll"|"measure"|"console",...}, measurements?:[{measure:"geometry"|"equal"|"scroll"|"style"|"attributes"|"count"|"duration",...}], timeoutMs?}. Measurements are returned as numbers.',
                },
                evidence: { type: 'boolean', description: 'Capture a screenshot per check (default true).' },
            },
            needsBrowser: true,
            execute: async (args, env) => {
                const declaredSteps = args.steps === undefined ? undefined : flowFromJson(args.steps);
                if (args.steps !== undefined && declaredSteps === undefined) {
                    return JSON.stringify({ ok: false, error: 'steps are not a supported flow: each step needs a known op and its fields' });
                }
                const objective = textArg(args, 'objective')
                    ?? (declaredSteps === undefined ? undefined : 'declared flow');
                if (objective === undefined)
                    return JSON.stringify({ ok: false, error: 'objective is required' });
                const problems = [];
                const checks = Array.isArray(args.checks)
                    ? args.checks.flatMap(entry => {
                        const item = entry;
                        const condition = conditionFrom(item.condition);
                        if (condition === undefined) {
                            problems.push(`a check has no supported condition: ${JSON.stringify(item.condition)}`);
                            return [];
                        }
                        const declared = Array.isArray(item.measurements) ? item.measurements : [];
                        const measurements = declared.flatMap(candidate => {
                            const spec = measureSpecFromJson(candidate);
                            return spec === undefined ? [] : [spec];
                        });
                        if (declared.length !== measurements.length) {
                            problems.push(`a check declares a measurement that is not supported: ${JSON.stringify(declared)}`);
                            return [];
                        }
                        return [{
                                description: typeof item.description === 'string' ? item.description : 'check',
                                condition,
                                measurements,
                                ...(numberArg(item, 'timeoutMs') === undefined ? {} : { timeoutMs: numberArg(item, 'timeoutMs') }),
                            }];
                    })
                    : [];
                const baseUrl = textArg(args, 'baseUrl');
                const wantsReport = checks.length > 0 || baseUrl !== undefined;
                const flow = declaredSteps === undefined ? undefined : await runFlow(env.session, declaredSteps);
                // Numbers are read before the checks: the checks may poll for seconds, and the
                // geometry a flow just produced is what the numbers are evidence of.
                const measured = [];
                for (const check of checks) {
                    if (check.measurements.length === 0)
                        continue;
                    measured.push({
                        check: check.description,
                        results: await evaluateMeasurements(env.session, check.measurements, {
                            check: condition => checkCondition(env.session, condition),
                        }),
                    });
                }
                const report = wantsReport
                    ? await runUiTest({
                        objective,
                        driver: env.session,
                        ...(baseUrl === undefined ? {} : { baseUrl }),
                        checks: checks.map(check => ({
                            description: check.description,
                            condition: check.condition,
                            ...(check.timeoutMs === undefined ? {} : { timeoutMs: check.timeoutMs }),
                        })),
                        evidence: args.evidence !== false,
                    })
                    : undefined;
                const diagnostics = await collectDiagnostics(env.session);
                const measurementsOk = measured.every(entry => entry.results.every(result => result.ok));
                const ok = problems.length === 0
                    && (flow === undefined || flow.ok)
                    && (report === undefined || report.ok)
                    && measurementsOk;
                return JSON.stringify({
                    ...(report === undefined ? { objective } : report),
                    ok,
                    ...(problems.length === 0 ? {} : { problems }),
                    ...(flow === undefined ? {} : { flow }),
                    ...(measured.length === 0 ? {} : { measurements: measured }),
                    diagnostics,
                });
            },
        },
        {
            name: 'aie_browser_wait',
            description: 'Wait for a deterministic page condition (url, text, element state) with a bounded timeout.',
            parameters: {
                condition: { type: 'json', required: true, description: '{kind:"url"|"text"|"element", ...}.' },
                timeoutMs: { type: 'integer', description: 'Timeout in milliseconds (0–30000).' },
            },
            needsBrowser: true,
            execute: async (args, env) => {
                const condition = conditionFrom(args.condition);
                if (condition === undefined)
                    return JSON.stringify({ ok: false, error: 'a supported condition is required' });
                const timeoutMs = numberArg(args, 'timeoutMs');
                const result = await verifyCondition(env.session, condition, timeoutMs === undefined ? {} : { timeoutMs });
                return JSON.stringify({ ok: result.ok, detail: result.detail });
            },
        },
        {
            name: 'aie_browser_look',
            description: 'Locate interactive elements from a screenshot through the vision model. Returns targets with confidence, coordinates tied to the captured viewport, box and expected result.',
            parameters: {
                target: { type: 'string', description: 'What to find, in plain words.' },
                minConfidence: { type: 'number', description: 'Minimum confidence, 0–1.' },
            },
            needsBrowser: true,
            execute: async (args, env) => {
                if (vision === undefined)
                    return JSON.stringify({ ok: false, error: 'no vision model is configured' });
                const target = textArg(args, 'target') ?? 'interactive elements a user would act on';
                try {
                    const location = await locateWithVision(env.session, target, vision);
                    return JSON.stringify(location === undefined
                        ? { ok: false, error: 'the vision model found no target above the confidence threshold' }
                        : { ok: true, ...location });
                }
                catch (error) {
                    return JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
        {
            name: 'aie_browser_shot',
            description: 'Capture a screenshot with its exact viewport, DPR and scroll offsets, so coordinates can be tied to pixels.',
            parameters: { fullPage: { type: 'boolean', description: 'Capture the full scrollable page.' } },
            needsBrowser: true,
            execute: async (args, env) => {
                const shot = await env.session.screenshot(args.fullPage === true ? { fullPage: true } : {});
                return { text: `Screenshot ${shot.viewport.width}x${shot.viewport.height} @${shot.viewport.dpr} dpr, scroll ${shot.viewport.scrollX},${shot.viewport.scrollY}`, image: shot.data };
            },
        },
    ];
}
export async function openSession(options) {
    return openPlaywrightSession({
        botId: options.botId,
        profileDir: options.profileDir,
        headless: options.headless,
        ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
        ...(options.connect === undefined ? {} : { connect: options.connect }),
        ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
    });
}
export function browserProviderSpec(vision) {
    return {
        id: BROWSER_PROVIDER_ID,
        name: 'Agent Intelligence Engine Browser',
        description: 'DOM-first browser interaction with structured snapshots, verified actions, coordinate pointing and one re-observed retry.',
        category: 'browser',
        supportsGrants: true,
        controlsPane: true,
        toolPrefixes: createBrowserTools().map(tool => tool.name),
        locales: {
            zh: {
                name: 'Agent Intelligence Engine 浏览器',
                description: 'DOM 优先的浏览器交互：结构化快照、动作后校验、坐标点击与重新观察后的一次重试。',
            },
        },
        toolDefs: createBrowserTools(vision),
        openSession,
    };
}
/** Register the browser provider when DS Bot serves the browser slot. */
export function registerBrowserProvider(ctx, options = {}) {
    const service = ctx.get('dsBotBrowser');
    if (service?.registerProvider === undefined)
        return undefined;
    const dispose = service.registerProvider(browserProviderSpec(options.vision));
    return typeof dispose === 'function' ? dispose : () => { };
}
