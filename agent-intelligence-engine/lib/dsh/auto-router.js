import { describeError } from "../core/errors.js";
const CLASSIFY_CHARS = 2_000;
function record(value) {
    return value !== null && typeof value === 'object' ? value : undefined;
}
function textOf(message) {
    const blocks = message?.content;
    if (!Array.isArray(blocks))
        return '';
    const text = blocks
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text)
        .join(' ');
    return text.slice(0, CLASSIFY_CHARS);
}
function sessionIdOf(agent) {
    const id = agent?.session?.header?.id ?? agent?.session?.id ?? agent?.id;
    return typeof id === 'string' && id !== '' ? id : undefined;
}
function routeOf(value) {
    const route = record(value);
    if (typeof route?.provider !== 'string' || typeof route.model !== 'string')
        return undefined;
    const target = { provider: route.provider, model: route.model };
    if (typeof route.reasoningEffort === 'string')
        target.reasoningEffort = route.reasoningEffort;
    return target;
}
function usageOf(value) {
    const usage = record(value);
    if (usage === undefined)
        return undefined;
    const number = (key) => (typeof usage[key] === 'number' ? usage[key] : undefined);
    const result = {
        ...(number('inputTokens') === undefined ? {} : { inputTokens: number('inputTokens') }),
        ...(number('cachedInputTokens') === undefined ? {} : { cachedInputTokens: number('cachedInputTokens') }),
        ...(number('outputTokens') === undefined ? {} : { outputTokens: number('outputTokens') }),
    };
    return Object.keys(result).length === 0 ? undefined : result;
}
/**
 * Applies routing to live sessions: on every claimed input it picks a route for the
 * coming turn, on outcome it records what actually ran. Passive mode makes it a no-op,
 * so installing the engine never changes a turn unless the operator opted in.
 */
export function installAutoRouter({ ctx, engine, logger, tools, beforeTurn }) {
    const states = new Map();
    const enabled = () => engine.mode !== 'passive' && engine.config.routing.autoRoute;
    const sessionEnabled = (sessionId) => {
        if (tools?.get === undefined)
            return true;
        try {
            return tools.get('aie_status', sessionId) !== undefined;
        }
        catch {
            // A failed visibility check must not silently reroute a Bot that switched the row off.
            return false;
        }
    };
    const stateOf = (id) => {
        const known = states.get(id);
        if (known !== undefined)
            return known;
        const fresh = { failures: 0 };
        states.set(id, fresh);
        return fresh;
    };
    const select = (agent, route, sessionId) => {
        try {
            const result = agent?.model?.select?.({
                provider: route.provider,
                model: route.model,
                ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
            });
            void Promise.resolve(result).catch(error => logger.warn('aie: selecting a route failed for %s: %s', sessionId, describeError(error)));
        }
        catch (error) {
            logger.warn('aie: selecting a route failed for %s: %s', sessionId, describeError(error));
        }
    };
    const onClaimed = (payload) => {
        try {
            beforeTurn?.();
        }
        catch (error) {
            logger.warn('aie: applying live settings failed: %s', describeError(error));
        }
        if (!enabled())
            return;
        try {
            const input = payload;
            const agent = input.agent;
            const sessionId = sessionIdOf(agent);
            if (sessionId === undefined)
                return;
            if (!sessionEnabled(sessionId))
                return;
            const state = stateOf(sessionId);
            const text = textOf(input.message);
            // A failed turn escalates the next one to the strongest class before the step is prepared.
            const decision = engine.route({
                text,
                ...(state.failures > 0 ? { routeClass: 'reasoning' } : {}),
                agentId: sessionId,
                taskId: sessionId,
            });
            if (decision.route === null) {
                logger.debug('aie: no route for %s: %s', sessionId, decision.reason);
                return;
            }
            select(agent, decision.route, sessionId);
            state.decision = decision;
            logger.debug('aie: %s routed to %s/%s (%s)', sessionId, decision.route.provider, decision.route.model, decision.routeClass);
        }
        catch (error) {
            logger.warn('aie: routing a claimed input failed: %s', describeError(error));
        }
    };
    const onSessionEvent = (session, event) => {
        try {
            const sessionId = sessionIdOf(record(session));
            if (sessionId === undefined)
                return;
            const type = record(event)?.type;
            const data = record(record(event)?.data);
            if (type === 'request/header') {
                const header = record(data?.header);
                const route = routeOf(record(header?.config));
                if (route !== undefined)
                    stateOf(sessionId).actual = route;
                return;
            }
            if (type === 'assistant/message') {
                const usage = usageOf(data?.usage);
                if (usage !== undefined)
                    stateOf(sessionId).usage = usage;
                return;
            }
            if (type !== 'turn/end')
                return;
            if (!enabled())
                return;
            const state = stateOf(sessionId);
            const route = state.actual ?? state.decision?.route ?? undefined;
            if (route === undefined)
                return;
            const reason = record(data?.reason);
            const kind = typeof reason?.kind === 'string' ? reason.kind : 'unknown';
            const failed = kind === 'error' || kind === 'aborted';
            const failureCode = kind === 'error'
                ? (typeof record(reason?.reason)?.kind === 'string' ? String(record(reason?.reason)?.kind) : 'TURN_ERROR')
                : kind === 'aborted' ? 'ABORTED' : undefined;
            engine.recordAttempt({
                route,
                routeClass: state.decision?.routeClass ?? 'default',
                category: state.decision?.category ?? 'unknown',
                ok: !failed,
                agentId: sessionId,
                taskId: sessionId,
                ...(state.usage === undefined ? {} : { usage: state.usage }),
                ...(failureCode === undefined ? {} : { failureCode }),
            });
            // Aborted turns are the user's choice, not a model failure; they do not escalate.
            state.failures = failed && kind === 'error' ? state.failures + 1 : 0;
            state.decision = undefined;
            state.actual = undefined;
            state.usage = undefined;
        }
        catch (error) {
            logger.warn('aie: recording a turn outcome failed: %s', describeError(error));
        }
    };
    const disposers = [];
    try {
        disposers.push(ctx.on?.('agent/inbox/claimed', onClaimed));
        disposers.push(ctx.on?.('session/event', onSessionEvent));
    }
    catch (error) {
        logger.warn('aie: installing the auto router failed: %s', describeError(error));
    }
    return () => {
        for (const dispose of disposers) {
            if (typeof dispose === 'function') {
                try {
                    dispose();
                }
                catch {
                    // A half-removed listener must not keep the other one registered.
                }
            }
        }
        states.clear();
    };
}
