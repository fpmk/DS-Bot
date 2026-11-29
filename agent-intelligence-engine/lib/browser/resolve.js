function normalize(value) {
    return (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}
function textOf(element) {
    return normalize([element.name, element.label, element.placeholder].filter(Boolean).join(' '));
}
function overlaps(point, element) {
    const { bbox } = element;
    return point.x >= bbox.x && point.x <= bbox.x + bbox.width && point.y >= bbox.y && point.y <= bbox.y + bbox.height;
}
/**
 * Resolve a target against a snapshot. Ref wins; role+name is exact before partial; a
 * point resolves geometrically. Ambiguity and obstruction are reported, never silently
 * resolved by guessing.
 */
export function resolveTarget(snapshot, target) {
    if (target.ref !== undefined) {
        const element = snapshot.elements.find(entry => entry.ref === target.ref);
        if (element === undefined)
            return { candidates: [], reason: `no element with ref ${target.ref}; take a new snapshot` };
        if (element.obstructedBy !== undefined)
            return { found: element, candidates: [element], reason: `covered by "${element.obstructedBy}"` };
        return { found: element, candidates: [element], reason: 'exact ref' };
    }
    if (target.x !== undefined && target.y !== undefined) {
        const point = { x: target.x, y: target.y };
        const hits = snapshot.elements.filter(element => element.visible && overlaps(point, element));
        // The innermost element wins; the snapshot lists parents first.
        const element = hits.at(-1);
        if (element === undefined)
            return { candidates: [], reason: `nothing interactive at (${point.x}, ${point.y})` };
        if (element.obstructedBy !== undefined)
            return { found: element, candidates: [element], reason: `covered by "${element.obstructedBy}"` };
        return { found: element, candidates: [element], reason: 'point hit-test' };
    }
    const role = normalize(target.role);
    const name = normalize(target.name ?? target.text);
    if (role === '' && name === '')
        return { candidates: [], reason: 'target names no ref, role, name or point' };
    const byRole = role === '' ? snapshot.elements : snapshot.elements.filter(element => normalize(element.role) === role);
    const exact = name === '' ? byRole : byRole.filter(element => normalize(element.name) === name || normalize(element.label) === name);
    const partial = name === '' ? [] : byRole.filter(element => textOf(element).includes(name));
    const matches = exact.length > 0 ? exact : partial;
    const usable = matches.filter(element => element.visible);
    if (usable.length === 0) {
        return { candidates: [], reason: `no visible element matching role="${target.role ?? '*'}" name="${target.name ?? target.text ?? '*'}"` };
    }
    if (usable.length > 1) {
        return {
            candidates: usable,
            reason: `${usable.length} elements match; be more specific (refs: ${usable.map(element => element.ref).join(', ')})`,
        };
    }
    const element = usable[0];
    if (element.obstructedBy !== undefined)
        return { found: element, candidates: [element], reason: `covered by "${element.obstructedBy}"` };
    return { found: element, candidates: [element], reason: exact.length > 0 ? 'exact role and name' : 'partial name match' };
}
export function accessibleSummary(snapshot, limit = 12) {
    return snapshot.elements
        .filter(element => element.visible)
        .slice(0, limit)
        .map(element => `${element.ref} ${element.role} "${element.name}"`)
        .join('; ');
}
