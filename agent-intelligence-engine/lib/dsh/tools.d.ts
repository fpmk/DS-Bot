import type { AgentIntelligence } from '../core/service.ts';
import type { ToolDefinition } from './context.ts';
/** The passive surface: read the engine, preview or explicitly apply a route. Nothing here
 * changes a turn on its own. */
export declare function createTools(engine: AgentIntelligence): ToolDefinition[];
