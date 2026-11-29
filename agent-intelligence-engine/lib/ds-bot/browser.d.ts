import type { PlaywrightSession } from '../browser/playwright.ts';
import type { Condition } from '../browser/types.ts';
import type { VisionComplete } from '../vision/types.ts';
import type { DshContext } from '../dsh/context.ts';
export declare const BROWSER_PROVIDER_ID = "aie:browser";
export declare const BROWSER_TOOL_PREFIX = "aie_browser_";
export interface BrowserProviderOpenOptions {
    botId: string;
    profileDir: string;
    headless: boolean;
    executablePath?: string;
    connect?: (botId: string) => Promise<string>;
    authorize?: (action: Record<string, unknown>) => Promise<void> | undefined;
}
interface ToolEnv {
    session: PlaywrightSession;
    botId: string;
    signal?: {
        throwIfAborted?(): void;
    };
}
interface BrowserToolDefinition {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    needsBrowser: true;
    execute: (args: Record<string, unknown>, env: ToolEnv) => Promise<unknown> | unknown;
}
/** A condition is data so a model can request it; arbitrary code never crosses the tool boundary. */
export declare function conditionFrom(value: unknown): Condition | undefined;
/** Vision is optional: without it every action stays DOM-first, unchanged. */
export declare function createBrowserTools(vision?: VisionComplete): BrowserToolDefinition[];
export declare function openSession(options: BrowserProviderOpenOptions): Promise<PlaywrightSession>;
export declare function browserProviderSpec(vision?: VisionComplete): Record<string, unknown>;
/** Register the browser provider when DS Bot serves the browser slot. */
export declare function registerBrowserProvider(ctx: DshContext, options?: {
    vision?: VisionComplete;
}): (() => void) | undefined;
export {};
