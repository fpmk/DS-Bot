import type { DshContext } from '../dsh/context.ts';
export declare const AIE_PLUGIN_ID = "agent-intelligence-engine";
export declare const AIE_TOOL_PREFIX = "aie_";
export interface DsBotPluginDescriptorSpec {
    id: string;
    name: string;
    description: string;
    version: string;
    category: string;
    toolPrefixes: string[];
    supportsPerBot: boolean;
    locales: Record<string, {
        name: string;
        description: string;
    }>;
    /** The DSH bundle this row belongs to; DS Bot lists a package once, not once per face. */
    packageName: string;
    mount: (host?: {
        addSystemPrompt?: (text: string) => void;
    }) => {
        dispose: () => void;
    };
}
/** The part of `ctx.dsBotPlugins` this adapter uses. */
export interface DsBotPluginsService {
    defineBotPlugin?: (spec: DsBotPluginDescriptorSpec) => unknown;
    registerPlugin?: (descriptor: unknown) => (() => void) | undefined;
    listPlugins?: () => unknown[];
}
/**
 * Register the engine as a DS Bot plugin so its `aie_*` tools can be switched off per Bot
 * and the plugin appears in DS Bot's plugin panel. The tools themselves are registered on
 * the DSH tools service, so they also work without DS Bot; this row exists for Bot-level
 * policy. Returns undefined when DS Bot is not installed.
 */
export declare function registerDsBotPlugin(ctx: DshContext, options?: {
    version?: string;
}): (() => void) | undefined;
