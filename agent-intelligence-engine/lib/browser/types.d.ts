export interface Viewport {
    width: number;
    height: number;
    dpr: number;
    scrollX: number;
    scrollY: number;
}
/** One interactive element from a DOM snapshot. Coordinates are CSS pixels. */
export interface ElementRecord {
    ref: string;
    role: string;
    name: string;
    tag: string;
    bbox: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    visible: boolean;
    enabled: boolean;
    inViewport: boolean;
    label?: string;
    placeholder?: string;
    /** The topmost element at the point when it is not this element (overlay/obstruction). */
    obstructedBy?: string;
}
export interface Snapshot {
    url: string;
    title: string;
    viewport: Viewport;
    elements: ElementRecord[];
    dialogs: string[];
}
export interface Screenshot {
    data: string;
    mediaType: 'image/png';
    viewport: Viewport;
    fullPage: boolean;
}
/** A way to name an element: an exact ref, a role+name, visible text, or a point. */
export interface Target {
    ref?: string;
    role?: string;
    name?: string;
    text?: string;
    x?: number;
    y?: number;
}
/**
 * The computed-style properties a test may read. A whitelist keeps a check to layout
 * facts that are stable across engines; anything else is a snapshot detail, not a number
 * worth asserting on.
 */
export declare const COMPUTED_STYLE_PROPERTIES: readonly ["grid-template-columns", "display", "overflow-wrap", "overflow-x", "overflow-y", "word-break", "white-space", "flex-wrap", "gap", "box-sizing", "visibility", "position"];
export type ComputedStyleProperty = (typeof COMPUTED_STYLE_PROPERTIES)[number];
/** Attributes a check may read: the ARIA state that says "busy", "disabled", or names. */
export declare const ATTRIBUTE_NAMES: readonly ["aria-busy", "aria-disabled", "role", "aria-label", "labels"];
export type AttributeName = (typeof ATTRIBUTE_NAMES)[number];
export interface ConsoleRecord {
    level: string;
    text: string;
    at: number;
    url?: string;
}
export interface PageErrorRecord {
    message: string;
    at: number;
}
export interface FailedRequestRecord {
    url: string;
    method?: string;
    failure: string;
    at: number;
}
/** What the browser saw go wrong during the run, from the moment the session opened. */
export interface RunDiagnostics {
    console: ConsoleRecord[];
    pageErrors: PageErrorRecord[];
    failedRequests: FailedRequestRecord[];
}
/** The numbers one declared measurement produced. */
export interface Measurement {
    measure: string;
    ok: boolean;
    detail: string;
    label?: string;
    values: Record<string, number | string | boolean | null>;
}
/**
 * A measurement is data, like a condition: the driver turns it into numbers, and a model
 * never gets to run code in the page through it.
 */
export type MeasureSpec = {
    measure: 'geometry';
    target: Target;
    of?: 'width' | 'height' | 'box';
} | {
    measure: 'equal';
    targets: Target[];
    property: 'width' | 'height';
    tolerance?: number;
}
/** One element's height against its own width: a square within the tolerance. */
 | {
    measure: 'square';
    target: Target;
    tolerance?: number;
} | {
    measure: 'scroll';
    target?: Target;
    axis?: 'x' | 'y' | 'both';
} | {
    measure: 'style';
    target: Target;
    properties?: readonly ComputedStyleProperty[];
} | {
    measure: 'attributes';
    target: Target;
    names?: readonly AttributeName[];
} | {
    measure: 'count';
    of: 'elements' | 'dialogs' | 'console-errors' | 'page-errors' | 'failed-requests';
}
/** How long a condition held (until='clears') or took to hold (until='holds'). */
 | {
    measure: 'duration';
    condition: Condition;
    until?: 'holds' | 'clears';
    timeoutMs: number;
};
export type Condition = {
    kind: 'url';
    equals?: string;
    contains?: string;
} | {
    kind: 'text';
    contains: string;
    missing?: boolean;
} | {
    kind: 'element';
    target: Target;
    state: 'visible' | 'hidden' | 'enabled';
} | {
    kind: 'attribute';
    target: Target;
    name: AttributeName;
    equals?: string;
    contains?: string;
    absent?: boolean;
} | {
    kind: 'style';
    target: Target;
    property: ComputedStyleProperty;
    equals?: string;
    contains?: string;
} | {
    kind: 'geometry';
    target: Target;
    property: 'width' | 'height';
    equals?: number;
    min?: number;
    max?: number;
    tolerance?: number;
}
/** Pairwise equality across a selector set: every pair within the tolerance. */
 | {
    kind: 'equal';
    targets: Target[];
    property: 'width' | 'height';
    tolerance?: number;
}
/** One element's height against its own width, e.g. a square icon button. */
 | {
    kind: 'square';
    target: Target;
    tolerance?: number;
}
/** Scroll overflow: scrollWidth against clientWidth (or the vertical pair). */
 | {
    kind: 'scroll';
    target?: Target;
    axis?: 'x' | 'y';
    max?: number;
}
/** Every declared measurement must hold. */
 | {
    kind: 'measure';
    specs: MeasureSpec[];
}
/** Console errors and failed requests for the run, from the moment the session opened. */
 | {
    kind: 'console';
    errors?: boolean;
    failedRequests?: boolean;
    allow?: string[];
} | {
    kind: 'custom';
    check: (snapshot: Snapshot) => boolean;
    description?: string;
};
/**
 * The browser surface the intelligence layer needs. A Playwright driver implements it
 * in the DSH entry; tests and other hosts can implement it with anything.
 */
export interface BrowserDriver {
    /** Navigation is optional: test hosts can drive an already-open page. */
    goto?(url: string): Promise<void>;
    snapshot(): Promise<Snapshot>;
    click(target: Target): Promise<void>;
    type(target: Target, text: string, submit?: boolean): Promise<void>;
    press(key: string): Promise<void>;
    scroll(target: {
        dy: number;
    } | {
        target: Target;
    }): Promise<void>;
    screenshot(options?: {
        fullPage?: boolean;
    }): Promise<Screenshot>;
    evaluateText?(): Promise<string>;
    sleep?(ms: number): Promise<void>;
    /** Read the declared numbers from the live page. Hosts without it can still run conditions. */
    measure?(spec: MeasureSpec): Promise<Measurement>;
    /** What the page reported during the run: console, page errors, failed requests. */
    diagnostics?(): Promise<RunDiagnostics> | RunDiagnostics;
    /** Resize the viewport, for a flow that proves a layout at two sizes. */
    setViewport?(size: {
        width: number;
        height: number;
    }): Promise<void>;
}
