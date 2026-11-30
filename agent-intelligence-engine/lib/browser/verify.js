import { collectDiagnostics, diagnosticCounts, evaluateMeasurement, evaluateMeasurements } from "./measure.js";
import { resolveTarget } from "./resolve.js";
const defaultSleep = async (ms) => { await new Promise(resolve => setTimeout(resolve, ms)); };
const near = (value, expected, tolerance) => Math.abs(value - expected) <= tolerance;
function stringValue(measurement, key) {
    const value = measurement.values[key];
    return typeof value === 'string' ? value : value === null || value === undefined ? null : String(value);
}
function numberValue(measurement, key) {
    const value = measurement.values[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function failure(detail, measurements) {
    return { ok: false, detail, ...(measurements === undefined ? {} : { measurements }) };
}
async function evaluateAttribute(driver, condition) {
    const measurement = await evaluateMeasurement(driver, { measure: 'attributes', target: condition.target, names: [condition.name] });
    const present = stringValue(measurement, condition.name);
    const label = `${condition.name} is ${present === null ? 'absent' : JSON.stringify(present)}`;
    if (condition.absent === true)
        return { ok: present === null || present === '', detail: label, measurements: [measurement] };
    if (present === null)
        return failure(`${condition.name} is absent`, [measurement]);
    if (condition.equals !== undefined && present !== condition.equals) {
        return failure(`${label}, expected ${JSON.stringify(condition.equals)}`, [measurement]);
    }
    if (condition.contains !== undefined && !present.includes(condition.contains)) {
        return failure(`${label}, expected to contain ${JSON.stringify(condition.contains)}`, [measurement]);
    }
    return { ok: true, detail: label, measurements: [measurement] };
}
async function evaluateStyle(driver, condition) {
    const measurement = await evaluateMeasurement(driver, { measure: 'style', target: condition.target, properties: [condition.property] });
    const value = stringValue(measurement, condition.property);
    const label = `${condition.property} is ${value === null ? 'unknown' : JSON.stringify(value)}`;
    if (value === null)
        return failure(`${condition.property} could not be read`, [measurement]);
    if (condition.equals !== undefined && value !== condition.equals) {
        return failure(`${label}, expected ${JSON.stringify(condition.equals)}`, [measurement]);
    }
    if (condition.contains !== undefined && !value.includes(condition.contains)) {
        return failure(`${label}, expected to contain ${JSON.stringify(condition.contains)}`, [measurement]);
    }
    return { ok: true, detail: label, measurements: [measurement] };
}
async function evaluateGeometry(driver, condition) {
    const measurement = await evaluateMeasurement(driver, { measure: 'geometry', target: condition.target, of: condition.property });
    const value = numberValue(measurement, condition.property);
    if (value === undefined)
        return failure(`${condition.property} could not be measured`, [measurement]);
    const unit = ' px';
    const tolerance = condition.tolerance ?? 0.5;
    if (condition.equals !== undefined && !near(value, condition.equals, tolerance)) {
        return failure(`${condition.property} is ${value}${unit}, expected ${condition.equals}${unit} ± ${tolerance}`, [measurement]);
    }
    if (condition.min !== undefined && value < condition.min) {
        return failure(`${condition.property} is ${value}${unit}, below the ${condition.min}${unit} minimum`, [measurement]);
    }
    if (condition.max !== undefined && value > condition.max) {
        return failure(`${condition.property} is ${value}${unit}, above the ${condition.max}${unit} maximum`, [measurement]);
    }
    return { ok: true, detail: `${condition.property} is ${value}${unit}`, measurements: [measurement] };
}
async function evaluateEqual(driver, condition) {
    const measurement = await evaluateMeasurement(driver, {
        measure: 'equal',
        targets: condition.targets,
        property: condition.property,
        ...(condition.tolerance === undefined ? {} : { tolerance: condition.tolerance }),
    });
    return { ok: measurement.ok, detail: measurement.detail, measurements: [measurement] };
}
async function evaluateSquare(driver, condition) {
    const measurement = await evaluateMeasurement(driver, {
        measure: 'square',
        target: condition.target,
        ...(condition.tolerance === undefined ? {} : { tolerance: condition.tolerance }),
    });
    return { ok: measurement.ok, detail: measurement.detail, measurements: [measurement] };
}
async function evaluateScroll(driver, condition) {
    const measurement = await evaluateMeasurement(driver, {
        measure: 'scroll',
        ...(condition.target === undefined ? {} : { target: condition.target }),
        ...(condition.axis === undefined ? {} : { axis: condition.axis }),
    });
    const max = condition.max ?? 0.5;
    const axis = condition.axis ?? 'x';
    const delta = axis === 'y' ? numberValue(measurement, 'deltaY') : numberValue(measurement, 'deltaX');
    if (delta === undefined)
        return failure('scroll overflow could not be measured', [measurement]);
    return {
        ok: delta <= max,
        detail: `${axis === 'y' ? 'vertical' : 'horizontal'} overflow is ${Math.round(delta * 100) / 100} px (max ${max} px)`,
        measurements: [measurement],
    };
}
async function evaluateSpecs(driver, specs, context) {
    const measurements = await evaluateMeasurements(driver, specs, context);
    const failed = measurements.filter(entry => !entry.ok);
    const detail = failed.length === 0
        ? `all ${measurements.length} measurements hold`
        : failed.map(entry => `${entry.measure}: ${entry.detail}`).join('; ');
    return { ok: failed.length === 0, detail, measurements };
}
async function evaluateConsole(driver, condition) {
    const diagnostics = await collectDiagnostics(driver);
    const allow = condition.allow ?? [];
    const allowed = (line) => allow.some(needle => line.includes(needle));
    const errors = diagnostics.console
        .filter(entry => /^(error|assert)$/i.test(entry.level))
        .filter(entry => !allowed(entry.text));
    const failed = diagnostics.failedRequests.filter(entry => !allowed(entry.url));
    const counts = diagnosticCounts(diagnostics);
    const measurements = [{
            measure: 'count',
            ok: (condition.errors !== true || errors.length === 0) && (condition.failedRequests !== true || failed.length === 0),
            detail: `${counts.consoleErrors} console error(s), ${counts.failedRequests} failed request(s)`,
            values: {
                'console-errors': counts.consoleErrors,
                'page-errors': counts.pageErrors,
                'failed-requests': counts.failedRequests,
            },
        }];
    const problems = [];
    if (condition.errors === true && errors.length > 0) {
        problems.push(`${errors.length} console error(s): ${errors.slice(0, 3).map(entry => entry.text.slice(0, 160)).join(' | ')}`);
    }
    if (condition.failedRequests === true && failed.length > 0) {
        problems.push(`${failed.length} failed request(s): ${failed.slice(0, 3).map(entry => `${entry.method ?? 'GET'} ${entry.url} (${entry.failure})`).join(' | ')}`);
    }
    return {
        ok: problems.length === 0,
        detail: problems.length === 0 ? 'the page reported no errors' : problems.join('; '),
        measurements,
    };
}
async function evaluate(driver, condition, snapshot, bodyText) {
    if (condition.kind === 'url') {
        const ok = (condition.equals === undefined || snapshot.url === condition.equals)
            && (condition.contains === undefined || snapshot.url.includes(condition.contains));
        return { ok, detail: `url is ${snapshot.url}` };
    }
    if (condition.kind === 'element') {
        const resolution = resolveTarget(snapshot, condition.target);
        const element = resolution.found;
        const visible = element !== undefined && element.visible;
        const enabled = element !== undefined && element.enabled;
        if (condition.state === 'visible')
            return { ok: visible, detail: element === undefined ? resolution.reason : `element is ${visible ? 'visible' : 'hidden'}` };
        if (condition.state === 'hidden')
            return { ok: !visible, detail: element === undefined ? 'element is absent' : `element is ${visible ? 'visible' : 'hidden'}` };
        return { ok: visible && enabled, detail: element === undefined ? resolution.reason : `element is ${enabled ? 'enabled' : 'disabled'}` };
    }
    if (condition.kind === 'text') {
        if (bodyText === undefined)
            return failure('this driver cannot read page text');
        const present = bodyText.includes(condition.contains);
        return { ok: condition.missing === true ? !present : present, detail: present ? 'text is present' : 'text is absent' };
    }
    if (condition.kind === 'attribute')
        return evaluateAttribute(driver, condition);
    if (condition.kind === 'style')
        return evaluateStyle(driver, condition);
    if (condition.kind === 'geometry')
        return evaluateGeometry(driver, condition);
    if (condition.kind === 'equal')
        return evaluateEqual(driver, condition);
    if (condition.kind === 'square')
        return evaluateSquare(driver, condition);
    if (condition.kind === 'scroll')
        return evaluateScroll(driver, condition);
    if (condition.kind === 'measure') {
        return evaluateSpecs(driver, condition.specs, { check: candidate => checkCondition(driver, candidate) });
    }
    if (condition.kind === 'console')
        return evaluateConsole(driver, condition);
    try {
        return { ok: condition.check(snapshot), detail: condition.description ?? 'custom condition' };
    }
    catch (error) {
        return failure(`the condition threw: ${error instanceof Error ? error.message : String(error)}`);
    }
}
/**
 * One immediate evaluation, without polling.
 *
 * A duration measurement needs exactly this: "is aria-busy true right now", asked in a
 * loop so the elapsed time is the number, not the boolean.
 */
export async function checkCondition(driver, condition) {
    let snapshot;
    try {
        snapshot = await driver.snapshot();
    }
    catch (error) {
        return failure(`the snapshot failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const bodyText = condition.kind === 'text' ? await driver.evaluateText?.() : undefined;
    return evaluate(driver, condition, snapshot, bodyText);
}
/** Poll a deterministic condition until it holds or the timeout expires. */
export async function verifyCondition(driver, condition, options = {}) {
    const timeoutMs = options.timeoutMs ?? 2_000;
    const pollMs = options.pollMs ?? 100;
    const sleep = options.sleep ?? driver.sleep ?? defaultSleep;
    const deadline = Date.now() + Math.max(0, timeoutMs);
    let last = { ok: false, detail: 'not checked' };
    let snapshot;
    for (;;) {
        try {
            snapshot = await driver.snapshot();
        }
        catch (error) {
            last = failure(`the check failed: ${error instanceof Error ? error.message : String(error)}`);
            snapshot = undefined;
            if (Date.now() >= deadline)
                break;
            await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
            continue;
        }
        try {
            const bodyText = condition.kind === 'text' ? await driver.evaluateText?.() : undefined;
            last = await evaluate(driver, condition, snapshot, bodyText);
            if (last.ok) {
                return { ok: true, detail: last.detail, snapshot, ...(last.measurements === undefined ? {} : { measurements: last.measurements }) };
            }
        }
        catch (error) {
            last = failure(`the check failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (Date.now() >= deadline)
            break;
        await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
    }
    return {
        ok: false,
        detail: last.detail,
        ...(snapshot === undefined ? {} : { snapshot }),
        ...(last.measurements === undefined ? {} : { measurements: last.measurements }),
    };
}
