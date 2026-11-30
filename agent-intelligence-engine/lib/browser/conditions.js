import { ATTRIBUTE_NAMES as ATTRIBUTE_NAME_LIST, COMPUTED_STYLE_PROPERTIES as STYLE_PROPERTY_LIST } from "./types.js";
function record(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}
function text(value) {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}
function finite(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function integer(value) {
    const found = finite(value);
    return found === undefined ? undefined : Math.round(found);
}
function oneOf(value, allowed) {
    return typeof value === 'string' && allowed.includes(value) ? value : undefined;
}
const STYLE_PROPERTIES = STYLE_PROPERTY_LIST;
const ATTRIBUTE_NAMES = ATTRIBUTE_NAME_LIST;
export function targetFromJson(value) {
    const item = record(value);
    if (item === undefined)
        return {};
    const target = {};
    for (const key of ['ref', 'role', 'name', 'text']) {
        const found = text(item[key]);
        if (found !== undefined)
            target[key] = found;
    }
    if (finite(item.x) !== undefined && finite(item.y) !== undefined) {
        target.x = finite(item.x);
        target.y = finite(item.y);
    }
    return target;
}
/** Up to eight targets, each of which must name something: a selector set, not a guess. */
function targetsFromJson(value) {
    if (!Array.isArray(value) || value.length === 0 || value.length > 8)
        return undefined;
    const targets = value.map(targetFromJson);
    return targets.some(target => Object.keys(target).length === 0) ? undefined : targets;
}
function stylePropertiesFromJson(value) {
    if (value === undefined)
        return [...STYLE_PROPERTIES];
    if (!Array.isArray(value) || value.length === 0 || value.length > STYLE_PROPERTIES.length)
        return undefined;
    const properties = value.flatMap(entry => {
        const property = oneOf(entry, STYLE_PROPERTIES);
        return property === undefined ? [] : [property];
    });
    return properties.length === 0 ? undefined : properties;
}
function attributeNamesFromJson(value) {
    if (value === undefined)
        return [...ATTRIBUTE_NAMES];
    if (!Array.isArray(value) || value.length === 0 || value.length > ATTRIBUTE_NAMES.length)
        return undefined;
    const names = value.flatMap(entry => {
        const name = oneOf(entry, ATTRIBUTE_NAMES);
        return name === undefined ? [] : [name];
    });
    return names.length === 0 ? undefined : names;
}
/**
 * A measurement arrives as data too: every field is a whitelisted name or a number, so a
 * model cannot smuggle code into the page through it.
 */
export function measureSpecFromJson(value) {
    const spec = record(value);
    if (spec === undefined)
        return undefined;
    if (spec.measure === 'geometry') {
        const target = targetFromJson(spec.target);
        if (Object.keys(target).length === 0)
            return undefined;
        const of = spec.of === undefined ? undefined : oneOf(spec.of, ['width', 'height', 'box']);
        return { measure: 'geometry', target, ...(of === undefined ? {} : { of }) };
    }
    if (spec.measure === 'equal') {
        const targets = targetsFromJson(spec.targets);
        const property = oneOf(spec.property, ['width', 'height']);
        if (targets === undefined || property === undefined)
            return undefined;
        const tolerance = finite(spec.tolerance);
        return { measure: 'equal', targets, property, ...(tolerance === undefined ? {} : { tolerance }) };
    }
    if (spec.measure === 'square') {
        const target = targetFromJson(spec.target);
        if (Object.keys(target).length === 0)
            return undefined;
        const tolerance = finite(spec.tolerance);
        return { measure: 'square', target, ...(tolerance === undefined ? {} : { tolerance }) };
    }
    if (spec.measure === 'scroll') {
        const hasTarget = record(spec.target) !== undefined;
        const target = hasTarget ? targetFromJson(spec.target) : undefined;
        if (hasTarget && (target === undefined || Object.keys(target).length === 0))
            return undefined;
        const axis = spec.axis === undefined ? undefined : oneOf(spec.axis, ['x', 'y', 'both']);
        return { measure: 'scroll', ...(target === undefined ? {} : { target }), ...(axis === undefined ? {} : { axis }) };
    }
    if (spec.measure === 'style') {
        const target = targetFromJson(spec.target);
        const properties = stylePropertiesFromJson(spec.properties);
        if (Object.keys(target).length === 0 || properties === undefined)
            return undefined;
        return { measure: 'style', target, properties };
    }
    if (spec.measure === 'attributes') {
        const target = targetFromJson(spec.target);
        const names = attributeNamesFromJson(spec.names);
        if (Object.keys(target).length === 0 || names === undefined)
            return undefined;
        return { measure: 'attributes', target, names };
    }
    if (spec.measure === 'count') {
        const of = oneOf(spec.of, ['elements', 'dialogs', 'console-errors', 'page-errors', 'failed-requests']);
        return of === undefined ? undefined : { measure: 'count', of };
    }
    if (spec.measure === 'duration') {
        const condition = conditionFromJson(spec.condition);
        const timeoutMs = integer(spec.timeoutMs);
        if (condition === undefined || timeoutMs === undefined || timeoutMs < 0)
            return undefined;
        const until = spec.until === undefined ? undefined : oneOf(spec.until, ['holds', 'clears']);
        return {
            measure: 'duration',
            condition,
            timeoutMs: Math.min(timeoutMs, 300_000),
            ...(until === undefined ? {} : { until }),
        };
    }
    return undefined;
}
function measurementsFromJson(value) {
    if (!Array.isArray(value) || value.length === 0 || value.length > 24)
        return undefined;
    const specs = value.flatMap(entry => {
        const spec = measureSpecFromJson(entry);
        return spec === undefined ? [] : [spec];
    });
    return specs.length === 0 ? undefined : specs;
}
/**
 * A condition arrives as data (from a model or a caller), never as code: only the
 * declared kinds are representable, and every field is a whitelisted name, a string or a
 * number.
 */
export function conditionFromJson(value) {
    const condition = record(value);
    if (condition === undefined)
        return undefined;
    if (condition.kind === 'url') {
        const equals = text(condition.equals);
        const contains = text(condition.contains);
        return equals === undefined && contains === undefined ? undefined : { kind: 'url', ...(equals === undefined ? {} : { equals }), ...(contains === undefined ? {} : { contains }) };
    }
    if (condition.kind === 'text') {
        const contains = text(condition.contains);
        return contains === undefined ? undefined : { kind: 'text', contains, ...(condition.missing === true ? { missing: true } : {}) };
    }
    if (condition.kind === 'element') {
        const state = condition.state === 'hidden' || condition.state === 'enabled' ? condition.state : 'visible';
        // The historical shape names the target flat on the condition; a nested `target` is
        // accepted too, so a flow step can carry one consistent Target object everywhere.
        const nested = record(condition.target) === undefined ? {} : targetFromJson(condition.target);
        return { kind: 'element', target: { ...targetFromJson(value), ...nested }, state };
    }
    if (condition.kind === 'attribute') {
        const target = targetFromJson(condition.target);
        const name = oneOf(condition.name, ATTRIBUTE_NAMES);
        if (Object.keys(target).length === 0 || name === undefined)
            return undefined;
        const equals = text(condition.equals);
        const contains = text(condition.contains);
        return {
            kind: 'attribute',
            target,
            name,
            ...(equals === undefined ? {} : { equals }),
            ...(contains === undefined ? {} : { contains }),
            ...(condition.absent === true ? { absent: true } : {}),
        };
    }
    if (condition.kind === 'style') {
        const target = targetFromJson(condition.target);
        const property = oneOf(condition.property, STYLE_PROPERTIES);
        const equals = text(condition.equals);
        const contains = text(condition.contains);
        if (Object.keys(target).length === 0 || property === undefined)
            return undefined;
        if (equals === undefined && contains === undefined)
            return undefined;
        return { kind: 'style', target, property, ...(equals === undefined ? {} : { equals }), ...(contains === undefined ? {} : { contains }) };
    }
    if (condition.kind === 'geometry') {
        const target = targetFromJson(condition.target);
        const property = oneOf(condition.property, ['width', 'height']);
        const equals = finite(condition.equals);
        const min = finite(condition.min);
        const max = finite(condition.max);
        const tolerance = finite(condition.tolerance);
        if (Object.keys(target).length === 0 || property === undefined)
            return undefined;
        if (equals === undefined && min === undefined && max === undefined)
            return undefined;
        return {
            kind: 'geometry',
            target,
            property,
            ...(equals === undefined ? {} : { equals }),
            ...(min === undefined ? {} : { min }),
            ...(max === undefined ? {} : { max }),
            ...(tolerance === undefined ? {} : { tolerance }),
        };
    }
    if (condition.kind === 'equal') {
        const targets = targetsFromJson(condition.targets);
        const property = oneOf(condition.property, ['width', 'height']);
        if (targets === undefined || property === undefined)
            return undefined;
        const tolerance = finite(condition.tolerance);
        return { kind: 'equal', targets, property, ...(tolerance === undefined ? {} : { tolerance }) };
    }
    if (condition.kind === 'square') {
        const target = targetFromJson(condition.target);
        if (Object.keys(target).length === 0)
            return undefined;
        const tolerance = finite(condition.tolerance);
        return { kind: 'square', target, ...(tolerance === undefined ? {} : { tolerance }) };
    }
    if (condition.kind === 'scroll') {
        const hasTarget = record(condition.target) !== undefined;
        const target = hasTarget ? targetFromJson(condition.target) : undefined;
        if (hasTarget && (target === undefined || Object.keys(target).length === 0))
            return undefined;
        const axis = condition.axis === undefined ? undefined : oneOf(condition.axis, ['x', 'y']);
        const max = finite(condition.max);
        return { kind: 'scroll', ...(target === undefined ? {} : { target }), ...(axis === undefined ? {} : { axis }), ...(max === undefined ? {} : { max }) };
    }
    if (condition.kind === 'measure') {
        const specs = measurementsFromJson(condition.specs);
        return specs === undefined ? undefined : { kind: 'measure', specs };
    }
    if (condition.kind === 'console') {
        const allow = Array.isArray(condition.allow)
            ? condition.allow.flatMap(entry => {
                const found = text(entry);
                return found === undefined ? [] : [found];
            })
            : [];
        return {
            kind: 'console',
            ...(condition.errors === true ? { errors: true } : {}),
            ...(condition.failedRequests === true ? { failedRequests: true } : {}),
            ...(allow.length === 0 ? {} : { allow }),
        };
    }
    return undefined;
}
