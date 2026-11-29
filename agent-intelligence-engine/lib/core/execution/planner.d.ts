import type { OperationCategory } from '../types.ts';
import type { ExecutionPlan } from './types.ts';
export declare function categoryOf(objective: string): OperationCategory;
/**
 * Turn an objective into an ordered plan without a model call. The templates are
 * deliberately small: phase 6 replaces the testing template with a real test planner.
 */
export declare function planTask(objective: string): ExecutionPlan;
