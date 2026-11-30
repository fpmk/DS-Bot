// Tool declarations on their way to a provider. DSH's own tools may carry JSON Schema
// definitions that a strict provider refuses: Gemini rejects a ref loop through required
// fields ("ref loops are only supported if they include optional or nullable property
// values, or a potentially-zero-length array items"), which the computer-use tool's
// recursive "any JSON value" argument produces. A plugin cannot rewrite those tools, so
// this normalizes the declaration at the request boundary instead: definitions inlined, a
// cycle replaced by "any value", and `const` sent as a one-value `enum` (Gemini has no
// const). The schema's meaning is unchanged; only its spelling is portable.
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** Inline `$ref`s, break cycles to "any value", and turn `const` into a one-value enum. */
export function providerSafeSchema(input) {
    if (!isRecord(input))
        return input;
    const defs = {
        ...(isRecord(input.$defs) ? input.$defs : {}),
        ...(isRecord(input.definitions) ? input.definitions : {}),
    };
    const target = (ref) => {
        if (typeof ref !== 'string')
            return undefined;
        if (ref.startsWith('#/$defs/'))
            return defs[ref.slice('#/$defs/'.length)];
        if (ref.startsWith('#/definitions/'))
            return defs[ref.slice('#/definitions/'.length)];
        return undefined;
    };
    const walk = (node, open) => {
        if (Array.isArray(node))
            return node.map(item => walk(item, open));
        if (!isRecord(node))
            return node;
        if (typeof node.$ref === 'string') {
            const resolved = target(node.$ref);
            // A loop that survives is what the provider refuses, so a cycle becomes "any value".
            if (resolved === undefined || open.has(node.$ref))
                return {};
            return walk(resolved, new Set(open).add(node.$ref));
        }
        const out = {};
        for (const [key, value] of Object.entries(node)) {
            if (key === '$defs' || key === 'definitions' || key === '$schema' || key === '$id' || key === '$comment')
                continue;
            if (key === 'const') {
                out.enum = [value];
                continue;
            }
            out[key] = walk(value, open);
        }
        return out;
    };
    return walk(input, new Set());
}
/** True when the schema contains a definition, ref or const worth rewriting. */
function needsRewrite(parameters) {
    const text = JSON.stringify(parameters);
    return text.includes('"$ref"') || text.includes('"$defs"') || text.includes('"definitions"') || text.includes('"const"');
}
/**
 * Normalize one request's tool declarations, keeping the objects that need no change so
 * that repeated requests do no work. Returns undefined when nothing had to change.
 */
export function normalizeToolSchemas(tools) {
    let changed = false;
    const out = tools.map((tool) => {
        if (!isRecord(tool) || !isRecord(tool.parameters) || !needsRewrite(tool.parameters))
            return tool;
        const safe = providerSafeSchema(tool.parameters);
        if (JSON.stringify(safe) === JSON.stringify(tool.parameters))
            return tool;
        changed = true;
        return { ...tool, parameters: safe };
    });
    return changed ? { tools: out, changed } : undefined;
}
