export interface ToolSchemaLike {
    name?: string;
    description?: string;
    parameters?: unknown;
    [key: string]: unknown;
}
/** Inline `$ref`s, break cycles to "any value", and turn `const` into a one-value enum. */
export declare function providerSafeSchema(input: unknown): unknown;
export interface ToolSchemaNormalization {
    tools: ToolSchemaLike[];
    changed: boolean;
}
/**
 * Normalize one request's tool declarations, keeping the objects that need no change so
 * that repeated requests do no work. Returns undefined when nothing had to change.
 */
export declare function normalizeToolSchemas(tools: readonly unknown[]): ToolSchemaNormalization | undefined;
