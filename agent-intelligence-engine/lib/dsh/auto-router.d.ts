import type { AgentIntelligence } from '../core/service.ts';
import type { DshContext } from './context.ts';
import type { Logger } from '../core/logger.ts';
export interface AutoRouterOptions {
    ctx: DshContext;
    engine: AgentIntelligence;
    logger: Logger;
}
/**
 * Applies routing to live sessions: on every claimed input it picks a route for the
 * coming turn, on outcome it records what actually ran. Passive mode makes it a no-op,
 * so installing the engine never changes a turn unless the operator opted in.
 */
export declare function installAutoRouter({ ctx, engine, logger }: AutoRouterOptions): () => void;
