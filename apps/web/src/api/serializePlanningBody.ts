import type { components } from "./schema.d.ts";

export type PlanningJobInput = components["schemas"]["CreatePlanningJobInput"];

export function serializePlanningBody(input: PlanningJobInput): string {
  const types = input.requestedTypes ?? input.imageTypes;
  return JSON.stringify({
    referenceSeries: input.referenceSeries,
    planningMode: input.planningMode,
    requestedTypes: types,
    requestedSuiteShots: input.requestedSuiteShots,
    requestedFixedShotIds: input.requestedFixedShotIds,
    ecommerceSkillRecipeIds: input.ecommerceSkillRecipeIds,
    imageTypes: types,
    userInstruction: input.userInstruction,
    candidatesPerType: input.candidatesPerType,
    targetImageCount: input.targetImageCount,
    imageResolution: input.imageResolution,
    imageAspectRatio: input.imageAspectRatio,
    regenerationKey: input.regenerationKey,
  });
}
