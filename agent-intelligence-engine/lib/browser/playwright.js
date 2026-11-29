import { chromium } from 'playwright-core';
const SNAPSHOT_SCRIPT = `(() => {
  const seen = []
  const selector = 'a[href],button,input,select,textarea,summary,[role],[contenteditable="true"],[tabindex]:not([tabindex="-1"])'
  const visible = el => {
    const style = getComputedStyle(el)
    const box = el.getBoundingClientRect()
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0 && box.width > 0 && box.height > 0
  }
  const pathOf = el => {
    const parts = []
    while (el && el.nodeType === 1 && el !== document.body) {
      let index = 1
      let sibling = el
      while ((sibling = sibling.previousElementSibling)) if (sibling.tagName === el.tagName) index += 1
      parts.unshift(el.tagName.toLowerCase() + ':nth-of-type(' + index + ')')
      el = el.parentElement
    }
    return parts.length ? 'body > ' + parts.join(' > ') : 'body'
  }
  const nameOf = el => (el.getAttribute('aria-label') || el.getAttribute('title') || (el.innerText || '').trim() || el.getAttribute('placeholder') || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').slice(0, 120)
  const roleOf = el => el.getAttribute('role') || ({
    BUTTON: 'button', A: 'link', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button',
  }[el.tagName] || (el.tagName === 'INPUT'
    ? (el.type === 'checkbox' ? 'checkbox' : el.type === 'radio' ? 'radio' : el.type === 'submit' || el.type === 'button' ? 'button' : 'textbox')
    : 'generic'))
  for (const el of Array.from(document.querySelectorAll(selector))) {
    if (!visible(el)) continue
    const box = el.getBoundingClientRect()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const top = document.elementFromPoint(x, y)
    const obstructed = top && top !== el && !el.contains(top) && !top.contains(el)
      ? (nameOf(top) || top.tagName.toLowerCase())
      : undefined
    seen.push({
      ref: 'e' + (seen.length + 1),
      role: roleOf(el),
      name: nameOf(el) || el.tagName.toLowerCase(),
      tag: el.tagName.toLowerCase(),
      bbox: { x: box.x, y: box.y, width: box.width, height: box.height },
      visible: true,
      enabled: !(el.disabled === true),
      inViewport: x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight,
      ...(obstructed ? { obstructedBy: obstructed } : {}),
      selector: pathOf(el),
    })
  }
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"],dialog[open]'))
    .filter(el => visible(el))
    .map(el => nameOf(el) || 'dialog')
  return {
    url: location.href,
    title: document.title,
    viewport: { width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1, scrollX: scrollX || 0, scrollY: scrollY || 0 },
    elements: seen,
    dialogs,
  }
})()`;
function riskyKind(label) {
    if (/\b(pay|purchase|checkout|buy)\b/i.test(label))
        return 'payment';
    if (/\b(delete|remove|destroy)\b/i.test(label))
        return 'delete';
    if (/\b(upload|attach)\b/i.test(label))
        return 'upload';
    if (/\b(download|export)\b/i.test(label))
        return 'download';
    return undefined;
}
export async function openPlaywrightSession(options) {
    const connect = options.connect;
    const context = connect !== undefined
        ? await (async () => {
            const browser = await chromium.connectOverCDP(await connect(options.botId));
            return browser.contexts()[0] ?? await browser.newContext();
        })()
        : await chromium.launchPersistentContext(options.profileDir, {
            headless: options.headless !== false,
            viewport: { width: 1280, height: 900 },
            acceptDownloads: true,
            ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
            args: ['--no-first-run', '--no-default-browser-check'],
        });
    const selectors = new Map();
    let page = context.pages()[0] ?? await context.newPage();
    const current = () => {
        const pages = context.pages();
        if (pages.length > 0)
            page = pages[pages.length - 1];
        return page;
    };
    const session = {
        ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
        async goto(url) {
            await current().goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        },
        async snapshot() {
            const raw = await current().evaluate(SNAPSHOT_SCRIPT);
            selectors.clear();
            const elements = raw.elements.map(element => {
                const { selector, ...record } = element;
                selectors.set(record.ref, selector);
                return record;
            });
            return {
                url: raw.url,
                title: raw.title,
                viewport: raw.viewport,
                dialogs: raw.dialogs,
                elements,
            };
        },
        async click(target) {
            if (target.x !== undefined && target.y !== undefined && target.ref === undefined && target.role === undefined && target.name === undefined && target.text === undefined) {
                await current().mouse.click(target.x, target.y);
                return;
            }
            const locator = await locate(target);
            const label = target.name ?? target.text ?? target.ref ?? 'element';
            const kind = riskyKind(label);
            if (kind !== undefined)
                await session.authorize?.({ kind, label, host: new URL(current().url()).hostname, evidenceComplete: false });
            await locator.click({ timeout: 5_000 });
        },
        async type(target, text, submit) {
            const locator = await locate(target);
            await locator.fill(text, { timeout: 5_000 });
            if (submit === true)
                await current().keyboard.press('Enter');
        },
        async press(key) {
            await current().keyboard.press(key);
        },
        async scroll(target) {
            if (target !== undefined && 'dy' in target) {
                await current().mouse.wheel(0, target.dy);
                return;
            }
            if (target !== undefined && 'target' in target)
                await (await locate(target.target)).scrollIntoViewIfNeeded();
        },
        async screenshot(options) {
            const buffer = await current().screenshot({ type: 'png', fullPage: options?.fullPage === true });
            const viewport = await current().evaluate(`({ width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1, scrollX: scrollX || 0, scrollY: scrollY || 0 })`);
            return { data: buffer.toString('base64'), mediaType: 'image/png', viewport, fullPage: options?.fullPage === true };
        },
        async evaluateText() {
            return await current().evaluate(`document.body ? document.body.innerText || '' : ''`);
        },
        async close() {
            if (connect !== undefined)
                return;
            await context.close().catch(() => { });
        },
    };
    async function locate(target) {
        const page = current();
        if (target.ref !== undefined) {
            const selector = selectors.get(target.ref);
            if (selector === undefined)
                throw new Error(`unknown ref ${target.ref}; take a new snapshot`);
            return page.locator(selector).first();
        }
        if (target.role !== undefined) {
            const byRole = page.getByRole(target.role, { name: target.name ?? target.text, exact: false });
            return byRole.first();
        }
        if (target.name !== undefined || target.text !== undefined)
            return page.getByText(target.name ?? target.text ?? '', { exact: false }).first();
        if (target.x !== undefined && target.y !== undefined)
            return page.locator(`body`).first();
        throw new Error('the target names no ref, role, name or point');
    }
    return session;
}
