import { describe, expect, it } from "vitest";
import { ECOMMERCE_SKILL_RECIPES, ECOMMERCE_SKILLS_SOURCE, getEcommerceSkillRecipes, minimumAssetsForRecipes } from "./ecommerce-recipes.js";

describe("ecommerce skill recipes", () => {
  it("pins the source revision and declares its license", () => {
    expect(ECOMMERCE_SKILLS_SOURCE).toMatchObject({
      repository: "https://github.com/dlazy-ai/ecommerce-skills",
      commit: "6abe180a6b58c86307b8b5842429faea0f5f5c50",
      license: "MIT",
    });
    expect(new Set(ECOMMERCE_SKILL_RECIPES.map((recipe) => recipe.id)).size).toBe(ECOMMERCE_SKILL_RECIPES.length);
  });

  it("combines input requirements by role without double-counting shared assets", () => {
    const selected = getEcommerceSkillRecipes(["flat-lay", "image-fusion"], "PLAN");
    expect(minimumAssetsForRecipes(selected)).toEqual([
      { role: "PRODUCT_TRUTH", minimum: 2 },
      { role: "STYLE_REFERENCE", minimum: 1 },
    ]);
  });

  it("rejects unknown recipe IDs and unavailable workflows", () => {
    expect(() => getEcommerceSkillRecipes(["unknown"], "PLAN")).toThrow("Unknown ecommerce skill recipe");
    expect(() => getEcommerceSkillRecipes(["fission-pattern"], "EDIT")).toThrow("not available for edit");
  });
});
