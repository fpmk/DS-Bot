/**
 * The computed-style properties a test may read. A whitelist keeps a check to layout
 * facts that are stable across engines; anything else is a snapshot detail, not a number
 * worth asserting on.
 */
export const COMPUTED_STYLE_PROPERTIES = [
    'grid-template-columns',
    'display',
    'overflow-wrap',
    'overflow-x',
    'overflow-y',
    'word-break',
    'white-space',
    'flex-wrap',
    'gap',
    'box-sizing',
    'visibility',
    'position',
];
/** Attributes a check may read: the ARIA state that says "busy", "disabled", or names. */
export const ATTRIBUTE_NAMES = ['aria-busy', 'aria-disabled', 'role', 'aria-label', 'labels'];
