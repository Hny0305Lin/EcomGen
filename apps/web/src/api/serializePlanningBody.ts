import type { components } from "./schema.d.ts";

export type PlanningJobInput = components["schemas"]["CreatePlanningJobInput"];

export function serializePlanningBody(input: PlanningJobInput): string {
  const types = input.requestedTypes ?? input.imageTypes;
  return JSON.stringify({
    ...input,
    requestedTypes: types,
    imageTypes: types,
  });
}
