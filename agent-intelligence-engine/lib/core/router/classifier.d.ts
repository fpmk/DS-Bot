import type { Classification, Operation, OperationCategory, OperationNeeds, RouteClass } from '../types.ts';
export declare function routeClassFor(category: OperationCategory, needs: OperationNeeds): RouteClass;
/**
 * Deterministic classification. It exists so the router can pick a cheap route without
 * a model call; an ambiguous operation says so through a low confidence rather than
 * pretending to know.
 */
export declare function classify(operation: Operation): Classification;
