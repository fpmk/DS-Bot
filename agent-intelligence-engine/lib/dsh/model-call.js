function record(value) {
    return value !== null && typeof value === 'object' ? value : undefined;
}
function usageOf(value) {
    const usage = record(value);
    if (usage === undefined)
        return undefined;
    const pick = (key) => (typeof usage[key] === 'number' ? usage[key] : undefined);
    const result = {
        ...(pick('inputTokens') === undefined ? {} : { inputTokens: pick('inputTokens') }),
        ...(pick('cachedInputTokens') === undefined ? {} : { cachedInputTokens: pick('cachedInputTokens') }),
        ...(pick('outputTokens') === undefined ? {} : { outputTokens: pick('outputTokens') }),
    };
    return Object.keys(result).length === 0 ? undefined : result;
}
/**
 * Turn the host's model service into the engine's `complete` hook: one routed call,
 * text collected from deltas, usage from the usage chunk. Errors become thrown failures
 * so the execution engine can classify and retry them.
 */
export function createModelCall(llm) {
    const service = llm;
    const stream = service?.stream;
    if (typeof stream !== 'function')
        return undefined;
    return async ({ prompt, route }) => {
        const chunks = stream.call(service, {
            provider: route.provider,
            model: route.model,
            ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
            messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        });
        let text = '';
        let usage;
        for await (const raw of chunks) {
            const chunk = record(raw);
            const type = chunk?.type;
            if (type === 'text-delta' && typeof chunk?.text === 'string') {
                text += chunk.text;
                continue;
            }
            if (type === 'usage') {
                usage = usageOf(chunk?.usage) ?? usage;
                continue;
            }
            if (type === 'finish') {
                const reason = record(chunk?.reason);
                if (reason?.kind === 'error' || reason?.type === 'error') {
                    const failure = record(reason.failure);
                    const message = typeof failure?.message === 'string' ? failure.message : 'the model call failed';
                    throw new Error(message);
                }
            }
        }
        return { text, ...(usage === undefined ? {} : { usage }) };
    };
}
