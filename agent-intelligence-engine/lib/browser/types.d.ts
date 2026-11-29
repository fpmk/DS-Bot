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
}
