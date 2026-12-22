import { describe, expect, it } from "vitest";
import { DRESS_FORM_SHOTS } from "@ecomgen/contracts";
import { DRESS_FORM_TABLETOP, dressFormGenerationDirection, dressFormShotNotes } from "./dress-form-prompt.js";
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

  it.each(["CHINESE", "ENGLISH"] as const)("keeps the dress form set and color consistent in %s", (language) => {
    for (const shot of DRESS_FORM_SHOTS) {
      const prompt = dressFormGenerationDirection(shot, language);
      expect(prompt).toContain(DRESS_FORM_TABLETOP[language]);
      if (shot.role === "DETAIL") {
        expect(prompt).toMatch(/crop tightly|紧凑取景/i);
        expect(prompt).not.toMatch(/80%|八成/);
      } else if (shot.role === "SCENE") {
        expect(prompt).not.toMatch(/80%|八成/);
      } else {
        expect(prompt).toMatch(/80%|八成/);
        expect(prompt).toMatch(/tabletop|桌面/);
      }
    }
  });

  it("updates old set notes while preserving garment patterns and product codes", () => {
    const revised = dressFormShotNotes("款号 P3500K。黑底暗红龙纹与系带。人台带落地底座，完整拍入底座落地点。使用哑黑无缝影棚弧幕，左上方低亮度、约 4200 开尔文的斜光。");
    expect(revised).toContain("P3500K");
    expect(revised).toContain("黑底暗红龙纹与系带");
    expect(revised).not.toMatch(/落地底座|落地点|哑黑无缝影棚弧幕|4200 开尔文|低亮度/);
  });

  it("rejects unknown recipe IDs and unavailable workflows", () => {
    expect(() => getEcommerceSkillRecipes(["unknown"], "PLAN")).toThrow("Unknown ecommerce skill recipe");
    expect(() => getEcommerceSkillRecipes(["fission-pattern"], "EDIT")).toThrow("not available for edit");
  });
});
