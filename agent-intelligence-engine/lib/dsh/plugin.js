import { resolveConfig } from "../core/config.js";
import { AieError, describeError } from "../core/errors.js";
import { Logger } from "../core/logger.js";
import { AgentIntelligence } from "../core/service.js";
import { registerDsBotPlugin } from "../ds-bot/adapter.js";
import { registerBrowserProvider } from "../ds-bot/browser.js";
import { createAttachmentVision } from "./vision-call.js";
import { Config, engineConfigFromRow, readRowConfig, updateGuiChoices } from "./config-schema.js";
import { installAutoRouter } from "./auto-router.js";
import { createModelCall } from "./model-call.js";
import { ConfigStore, configPathFor } from "../config/index.js";
import { createFileConfigIo, dshHome } from "./config-file.js";
import { createTools } from "./tools.js";
import { normalizeToolSchemas } from "./tool-schema.js";
export const name = 'agent-intelligence-engine';
export const inject = ['tools'];
const SERVICE_NAME = 'agentIntelligence';
function logSink(ctx) {
    const logger = ctx.logger;
    if (logger === undefined)
        return console;
    return {
        error: (...args) => logger.error?.(...args),
        warn: (...args) => logger.warn?.(...args),
        info: (...args) => logger.info?.(...args),
        debug: (...args) => logger.debug?.(...args),
    };
}
/**
 * DSH plugin entry. A bad configuration fails activation with a readable message; every
 * runtime failure inside the engine is caught and reported, never allowed to break a turn.
 */
export function apply(ctx, rawConfig = {}) {
    const readRow = () => engineConfigFromRow(readRowConfig(rawConfig));
    const config = resolveConfig(readRow());
    const logger = new Logger(config.logLevel, logSink(ctx));
    const engine = new AgentIntelligence({ config, logger });
    if (Config === undefined)
        logger.warn('aie: settings schema unavailable (schemastery not resolvable); the settings page will not appear');
    // The route fields are selects, so the form offers only models this host serves. The
    // catalog arrives after mount (the llm service may appear late), and routes change with
    // the settings, so the offers are refreshed whenever either can have moved.
    const routeText = (value) => {
        if (typeof value === 'string')
            return value.trim();
        const target = value;
        return typeof target?.provider === 'string' && typeof target.model === 'string' ? `${target.provider}/${target.model}` : '';
    };
    const effortText = (target) => {
        const entry = target !== null && typeof target === 'object' ? target : undefined;
        return typeof entry?.reasoningEffort === 'string' ? entry.reasoningEffort : '';
    };
    const syncGuiChoices = () => {
        try {
            updateGuiChoices({
                models: engine.capabilities.all().map(info => ({
                    provider: info.provider,
                    model: info.model,
                    ...(info.inputModalities === undefined ? {} : { images: info.inputModalities.includes('image') }),
                    ...(info.reasoningEfforts === undefined ? {} : { efforts: info.reasoningEfforts }),
                })),
                aliases: Object.keys(engine.config.modelAliases ?? {}),
                currentEfforts: {
                    fast: effortText(engine.config.models.fast),
                    economy: effortText(engine.config.models.economy),
                    reasoning: effortText(engine.config.models.reasoning),
                    vision: effortText(engine.config.models.vision),
                    decision: effortText(engine.config.models.decision),
                },
                current: {
                    fast: routeText(engine.config.models.fast),
                    economy: routeText(engine.config.models.economy),
                    reasoning: routeText(engine.config.models.reasoning),
                    vision: routeText(engine.config.models.vision),
                    decision: routeText(engine.config.models.decision),
                },
            });
        }
        catch (error) {
            logger.warn('aie: updating the settings choices failed:', describeError(error));
        }
    };
    // The settings page writes volatile fields; this row's live references make them
    // visible without a restart, so re-read and apply them before work starts.
    let appliedSignature = JSON.stringify(readRow());
    const syncSettings = () => {
        try {
            // Runs every poll, so a catalog that settles late still reaches the form.
            syncGuiChoices();
            const next = readRow();
            const signature = JSON.stringify(next);
            if (signature === appliedSignature)
                return;
            engine.reconfigure(next);
            appliedSignature = signature;
            syncGuiChoices();
            logger.info('aie: settings changed; configuration applied without a restart');
        }
        catch (error) {
            logger.warn('aie: a settings change could not be applied:', describeError(error));
        }
    };
    ctx.provide?.(SERVICE_NAME, engine);
    const settingsPath = configPathFor(dshHome());
    if (settingsPath !== undefined) {
        const store = new ConfigStore(createFileConfigIo(settingsPath));
        engine.attachConfigStore(store);
        void engine.loadPersistedConfig().then(loaded => {
            if (loaded)
                logger.info('aie: applied the stored configuration from %s', settingsPath);
        }).catch(error => logger.warn('aie: reading the stored configuration failed:', describeError(error)));
    }
    // Volatile references have no change event; a cheap poll makes a GUI save visible
    // within a second instead of waiting for the next turn or tool call.
    ctx.effect(() => {
        const timer = setInterval(syncSettings, 1_000);
        timer.unref?.();
        return () => clearInterval(timer);
    }, 'aie:settings-sync');
    const tools = ctx.get('tools');
    if (tools === undefined)
        throw new AieError('NO_TOOLS', 'the tools service is required and was not available');
    ctx.effect(() => {
        const definitions = createTools(engine).map(tool => ({
            ...tool,
            execute: (args, exec) => {
                syncSettings();
                return tool.execute(args, exec);
            },
        }));
        const disposers = [];
        try {
            for (const tool of definitions)
                disposers.push(tools.register(tool));
            logger.info('aie: mounted (mode=%s, tools=%d)', config.mode, definitions.length);
        }
        catch (error) {
            logger.warn('aie: tool registration failed:', describeError(error));
        }
        return () => {
            for (const dispose of disposers.reverse()) {
                if (typeof dispose === 'function') {
                    try {
                        dispose();
                    }
                    catch {
                        // A half-removed tool must not keep the rest registered.
                    }
                }
            }
        };
    }, 'aie:tools');
    // DSH's own tools can carry declarations a strict provider refuses (Gemini rejects a ref
    // loop through required fields, which the computer-use tool has). A plugin cannot change
    // those tools, so their declaration is normalized once, on the way out.
    ctx.effect(() => {
        const service = ctx.get('llm');
        const stream = service?.stream;
        if (typeof stream !== 'function' || typeof ctx.on !== 'function')
            return undefined;
        const owner = service;
        const rewritten = new WeakSet();
        const handle = (...args) => {
            const [rawOptions, rawNext] = args;
            const next = typeof rawNext === 'function' ? rawNext : () => undefined;
            try {
                if (typeof rawOptions !== 'object' || rawOptions === null)
                    return next();
                const options = rawOptions;
                if (rewritten.has(options))
                    return next();
                const tools = options.tools;
                if (!Array.isArray(tools) || tools.length === 0)
                    return next();
                const normalized = normalizeToolSchemas(tools);
                if (normalized === undefined)
                    return next();
                const patched = { ...options, tools: normalized.tools };
                rewritten.add(patched);
                return stream.call(owner, patched);
            }
            catch (error) {
                logger.warn('aie: normalizing tool declarations failed:', describeError(error));
                return next();
            }
        };
        const off = ctx.on('llm/stream', handle);
        return typeof off === 'function' ? () => { off(); } : undefined;
    }, 'aie:tool-schemas');
    // Every attachment is guarded: an exception inside an inject callback would otherwise
    // fail the host's boot, which is exactly what the engine promises never to do.
    const toolsForRouting = tools;
    ctx.effect(() => installAutoRouter({ ctx, engine, logger, tools: toolsForRouting, beforeTurn: syncSettings }), 'aie:auto-router');
    ctx.inject(['llm'], child => {
        try {
            const llm = child.get('llm');
            engine.useLlm(llm);
            syncGuiChoices();
            // The catalog is read asynchronously; offer its models as soon as it settles.
            void engine.capabilities.whenSettled().then(() => syncGuiChoices());
            const complete = createModelCall(llm);
            if (complete !== undefined)
                engine.useHost({ complete });
            const refreshCatalog = () => {
                engine.refreshCapabilities();
                syncGuiChoices();
            };
            // `llm/models-updated` says a provider's catalog changed; `llm/adapters-updated`
            // says a provider registered — the event that matters when this row mounts first.
            child.on?.('llm/models-updated', refreshCatalog);
            child.on?.('llm/adapters-updated', refreshCatalog);
            // Providers may register without any event reaching this row (a late adapter, or a
            // host whose boot order differs), so keep asking for a bounded while the catalog is
            // empty. `health.modelsKnown` is what tells a user whether that discovery worked.
            let catalogChecks = 0;
            const ensureCatalog = () => {
                if (engine.capabilities.size > 0 || catalogChecks >= 20)
                    return;
                catalogChecks += 1;
                refreshCatalog();
                const timer = setTimeout(ensureCatalog, 500);
                timer.unref?.();
            };
            ensureCatalog();
            child.effect(() => () => engine.useLlm(undefined), 'aie:llm');
        }
        catch (error) {
            logger.warn('aie: attaching llm failed:', describeError(error));
        }
    });
    ctx.inject(['agents'], child => {
        try {
            engine.useAgents(child.get('agents'));
            child.effect(() => () => engine.useAgents(undefined), 'aie:agents');
        }
        catch (error) {
            logger.warn('aie: attaching agents failed:', describeError(error));
        }
    });
    // DS Bot may mount before or after this row; inject waits for the service either way.
    ctx.inject(['dsBotBrowser'], child => {
        try {
            const vision = createAttachmentVision({ llm: child.get('llm'), attachments: child.get('attachments'), engine });
            const dispose = registerBrowserProvider(child, vision === undefined ? {} : { vision });
            logger.info(dispose === undefined ? 'aie: browser slot unavailable; no browser provider registered' : 'aie: browser provider registered');
            child.effect(() => () => {
                dispose?.();
            }, 'aie:browser');
        }
        catch (error) {
            logger.warn('aie: registering the browser provider failed:', describeError(error));
        }
    });
    ctx.inject(['dsBotPlugins'], child => {
        try {
            const dispose = registerDsBotPlugin(child);
            engine.noteDsBot(dispose !== undefined);
            logger.info(dispose === undefined ? 'aie: DS Bot not present; global tools only' : 'aie: registered as a DS Bot plugin');
            child.effect(() => () => {
                dispose?.();
                engine.noteDsBot(false);
            }, 'aie:ds-bot');
        }
        catch (error) {
            logger.warn('aie: registering the DS Bot plugin row failed:', describeError(error));
        }
    });
    ctx.effect(() => () => {
        try {
            engine.dispose();
        }
        catch (error) {
            ctx.logger?.warn?.('aie: dispose failed:', describeError(error));
        }
    }, 'aie:lifecycle');
}
