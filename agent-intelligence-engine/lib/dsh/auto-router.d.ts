import type { AgentIntelligence } from '../core/service.ts';
import type { DshContext } from './context.ts';
import type { Logger } from '../core/logger.ts';
export interface AutoRouterOptions {
    ctx: DshContext;
    engine: AgentIntelligence;
    logger: Logger;
    /** When present, a session that cannot see `aie_status` (the row is off for that Bot)
     * is left alone, so the per-Bot switch also switches routing off. */
    tools?: {
        get?: (name: string, scope?: string) => unknown;
    };
    /** Runs before each claimed turn, so live settings edits are applied first. */
    beforeTurn?: () => void;
}
/**
 * Applies routing to live sessions: on every claimed input it picks a route for the
 * coming turn, on outcome it records what actually ran. Passive mode makes it a no-op,
 * so installing the engine never changes a turn unless the operator opted in.
 */
export declare function installAutoRouter({ ctx, engine, logger, tools, beforeTurn }: AutoRouterOptions): () => void;
