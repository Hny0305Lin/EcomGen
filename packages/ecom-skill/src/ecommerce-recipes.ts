import { DRESS_FORM_RECIPE_ID, DRESS_FORM_RECIPE_VERSION, MIN_DRESS_FORM_SHOTS } from "@ecomgen/contracts";
import { DRESS_FORM_TABLETOP } from "./dress-form-prompt.js";

/**
 * 经过 EcomGen 约束改写的 ecommerce-skills 配方索引。
 * 上游原始 SKILL.md 与脚本不参与运行时，能力和素材前置条件在这里结构化维护。
 */
export const ECOMMERCE_SKILLS_SOURCE = Object.freeze({
  repository: "https://github.com/dlazy-ai/ecommerce-skills",
  commit: "6abe180a6b58c86307b8b5842429faea0f5f5c50",
  license: "MIT",
  licenseCopyright: "Copyright (c) 2026 dlazy",
});

export type EcomSkillRecipeWorkflow = "PLAN" | "EDIT";
export type EcomSkillRecipeAssetRole = "PRODUCT_TRUTH" | "STYLE_REFERENCE";

export interface EcomSkillRecipe {
  id: string;
  name: string;
  description: string;
  workflows: readonly EcomSkillRecipeWorkflow[];
  requiredAssets: readonly { role: EcomSkillRecipeAssetRole; minimum: number }[];
  minimumInputImages: number;
  requiresImageGeneration: boolean;
  requiresImageEdit: boolean;
  promptGuidance: string;
}

/** 由 autoInferenceCount 分配的镜头单独分组，不参与普通配方的平均分配。 */
export const IMAGE_INFERENCE_RECIPE_ID = "image-inference";
/** 自动推理的分镜策略参与规划去重，避免升级后命中旧的纯场景任务。 */
export const IMAGE_INFERENCE_RECIPE_VERSION = 3;
/** 规划校验后写入分镜的内部分类，不参与用户选配方。 */
export const REFERENCE_STYLE_RECIPE_ID = "reference-style";

function sceneRecipe(id: string, name: string, description: string, direction: string): EcomSkillRecipe {
  return {
    id, name, description, workflows: ["PLAN"],
    requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }], minimumInputImages: 1,
    requiresImageGeneration: true, requiresImageEdit: false,
    promptGuidance: direction + " Keep the exact PRODUCT_TRUTH item prominent, with credible scale, perspective, support and contact shadows. Give each shot a distinct setting, action or framing. Avoid unsupported uses, claims or bundled accessories.",
  };
}

// EcomGen 本地场景配方。场景限定环境，具体地点、用法和尺度由商品决定。
const sceneRecipes = [
  sceneRecipe("outdoor-scene", "户外场景图", "根据商品用途选择街区、公园或营地，匹配自然光与落地阴影。",
    "Choose a plausible outdoor location for this product and a real moment of use. Vary terrain, viewpoint and time of day. Match sunlight and cast shadows. Do not imply water resistance, ruggedness or weather ratings."),
  sceneRecipe("indoor-scene", "室内场景图", "结合商品用途布置居家、办公或店内空间，表现使用细节。",
    "Select a specific indoor room and activity suited to the item. Use window light or task lighting, realistic furniture and a restrained foreground. Show placement, reach and interaction without hiding the product."),
  sceneRecipe("courtyard-scene", "庭院效果图", "用庭院、露台的铺装与绿植交代比例，展示整体摆放效果。",
    "Stage the product in a residential courtyard, garden or patio. Use paving lines, planting and furniture as scale cues. Show its relationship to the whole space and closer usable viewpoints, without inventing fixtures, installation requirements or weatherproofing."),
];

/** 场景配方允许同一生活场景模板承载多个不同的使用情境。 */
export function isSceneRecipe(id: string | undefined): boolean {
  return sceneRecipes.some((recipe) => recipe.id === id);
}

const recipes: readonly EcomSkillRecipe[] = [
  ...sceneRecipes,
  {
    id: REFERENCE_STYLE_RECIPE_ID, name: "参考图风格",
    description: "逐张分析参考图的构图、光影、配色和版式，以产品图为准还原商品。",
    workflows: ["PLAN"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }, { role: "STYLE_REFERENCE", minimum: 1 }], minimumInputImages: 2,
    requiresImageGeneration: true, requiresImageEdit: false,
    promptGuidance: "Match the bound reference's art direction and layout with the actual product from PRODUCT_TRUTH.",
  },
  {
    id: IMAGE_INFERENCE_RECIPE_ID, name: "看图自动推理",
    description: "根据产品图和参考图的版式，按平台要求搭配主图、卖点信息图、细节、款式和使用场景。",
    workflows: ["PLAN"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }], minimumInputImages: 1,
    requiresImageGeneration: true, requiresImageEdit: false,
    promptGuidance: "Design a coordinated marketplace listing. Identify the product and distinct variants from all product images. Translate reference layouts into original product-led selling visuals, each answering a different buyer question. Use a mix of shot roles and templates. A change of location, prop, pose or camera angle alone is not a new selling point.",
  },
  // EcomGen 自有配方，补充上游目录中的实体人台棚拍流程。
  {
    id: DRESS_FORM_RECIPE_ID, name: "服装人台多视角",
    description: "暖米白人台直接放在胡桃木桌上，背景花瓶虚化。可加左右前后 45° 和工艺细节。开启成人道具氛围图后，第 9 镜起为不同的道具搭配。",
    workflows: ["PLAN"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }], minimumInputImages: 1,
    requiresImageGeneration: true, requiresImageEdit: false,
    promptGuidance: `Photograph the exact garment with natural drape. ${DRESS_FORM_TABLETOP.ENGLISH} Rotate the dressed form for each view while keeping a fixed waist-height camera and scale. Use only the assigned dressFormShots in order, starting with the front view. Left and right are the dress form's own sides. Follow the supplied shot list for front and rear obliques. When the adult props option is selected, plan the eight garment views and reserve all following slots for the application's prop scenes. Otherwise use available slots for distinct source-visible details, and include a foreground prop scene only if listed and supported by clear product evidence. Flag unobserved areas for review.`,
  },
  {
    id: "fission-pattern", name: "一图裂变套图", description: "以一张商品图规划多个角度、细节和使用场景。",
    workflows: ["PLAN"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }], minimumInputImages: 1,
    requiresImageGeneration: true, requiresImageEdit: false,
    promptGuidance: "Plan a varied product-image set from the same PRODUCT_TRUTH source. Keep the verified product identity constraints consistent across shots while changing camera position, crop, or scene. Do not invent product structure or claims.",
  },
  {
    id: "item-detail", name: "商品详情模块", description: "规划分块详情视觉，短文案仅使用已核验商品事实。",
    workflows: ["PLAN"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }], minimumInputImages: 1,
    requiresImageGeneration: true, requiresImageEdit: false,
    promptGuidance: "Plan separate detail-page modules with one visual purpose per shot. Any visible product claim must be grounded in project verifiedFacts. Do not generate specifications, measurements, certifications, benefits, discounts, or comparison data that are absent from verifiedFacts. Keep user-editable copy concise.",
  },
  {
    id: "item-selling-point", name: "卖点主图", description: "规划主图与短卖点文案，禁止未经核验的功效或促销表达。",
    workflows: ["PLAN"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }], minimumInputImages: 1,
    requiresImageGeneration: true, requiresImageEdit: false,
    promptGuidance: "Plan a clear product-led hero image. Use only claims explicitly present in project verifiedFacts, and obey prohibitedClaims. Never invent promotions, discounts, price comparisons, certifications, or absolute claims. If no verified copy is available, plan a visual-only image without claims.",
  },
  {
    id: "flat-lay", name: "服装平铺上身", description: "将服装商品图与姿势/场景参考图组合规划为模特上身图。",
    workflows: ["PLAN", "EDIT"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }, { role: "STYLE_REFERENCE", minimum: 1 }], minimumInputImages: 2,
    requiresImageGeneration: true, requiresImageEdit: true,
    promptGuidance: "Use PRODUCT_TRUTH as the exact garment source and STYLE_REFERENCE only for pose, framing, lighting, or scene. Preserve garment identity and all visible details. Do not infer unseen construction or alter product facts. Respect PIXEL_PROTECTED and protected areas when editing.",
  },
  {
    id: "wear-everything", name: "鞋包配饰真人穿戴", description: "将商品与模特参考图组合，规划自然佩戴位置和比例。",
    workflows: ["PLAN", "EDIT"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 1 }, { role: "STYLE_REFERENCE", minimum: 1 }], minimumInputImages: 2,
    requiresImageGeneration: true, requiresImageEdit: true,
    promptGuidance: "Use PRODUCT_TRUTH for the accessory and STYLE_REFERENCE for the model, pose, and scene. Specify anatomically plausible placement and scale. Keep product color, material, hardware, logo, and visible construction faithful. Do not claim unseen properties.",
  },
  {
    id: "image-fusion", name: "多单品搭配融图", description: "组合多件独立商品素材，并逐件指定穿着或摆放位置。",
    workflows: ["PLAN", "EDIT"], requiredAssets: [{ role: "PRODUCT_TRUTH", minimum: 2 }], minimumInputImages: 2,
    requiresImageGeneration: true, requiresImageEdit: true,
    promptGuidance: "Name every PRODUCT_TRUTH item and assign it a distinct placement. Preserve each item's identity independently. Do not silently omit supplied items or fabricate item attributes. Any unprovided styling elements must remain generic and must not be presented as included product contents.",
  },
  {
    id: "one-shot", name: "商品图换模特/背景", description: "基于已有结果规划换模特、换背景或两者同时替换。",
    workflows: ["EDIT"], requiredAssets: [], minimumInputImages: 1,
    requiresImageGeneration: false, requiresImageEdit: true,
    promptGuidance: "State explicitly which regions may change and preserve the product's verified identity. Keep untouched regions stable. Do not perform a face swap to a specific real person or create an endorsement claim.",
  },
  {
    id: "item-change-background", name: "商品换背景", description: "保留商品主体，生成与其光向匹配的场景背景。",
    workflows: ["EDIT"], requiredAssets: [], minimumInputImages: 1,
    requiresImageGeneration: false, requiresImageEdit: true,
    promptGuidance: "Change the scene around the existing product. Preserve product identity, geometry, material, and visible details. Describe plausible placement, perspective, contact shadow, and lighting. Do not imply an unverified product use or capability.",
  },
  {
    id: "item-repair", name: "商品图精修", description: "改善摆放、随机褶皱和光照，同时保留商品结构与可见缺陷。",
    workflows: ["EDIT"], requiredAssets: [], minimumInputImages: 1,
    requiresImageGeneration: false, requiresImageEdit: true,
    promptGuidance: "Retouch presentation and lighting while preserving product shape, color, pattern, hardware, and structural folds. Do not conceal damage, stains, or defects and do not turn a defective product into a claimed undamaged one.",
  },
  {
    id: "clothing-detail", name: "服装工艺细节图", description: "放大素材中可见的服装部位，禁止编造不可见工艺。",
    workflows: ["EDIT"], requiredAssets: [], minimumInputImages: 1,
    requiresImageGeneration: false, requiresImageEdit: true,
    promptGuidance: "Create one close-up of a construction detail that is clearly visible in the source. Preserve its color and pattern. Do not invent fabric composition, stitching, trims, or hidden construction. Mark uncertain details for human review.",
  },
];

export const ECOMMERCE_SKILL_RECIPES: readonly EcomSkillRecipe[] = Object.freeze(recipes);

export const ECOMMERCE_SKILL_RECIPES_HASH = `ecommerce-skills@${ECOMMERCE_SKILLS_SOURCE.commit}+dress-form.${DRESS_FORM_RECIPE_VERSION}+scenes.1+inference.${IMAGE_INFERENCE_RECIPE_VERSION}`;

export function getEcommerceSkillRecipe(id: string): EcomSkillRecipe | undefined {
  return ECOMMERCE_SKILL_RECIPES.find((recipe) => recipe.id === id);
}

export function getEcommerceSkillRecipes(ids: readonly string[], workflow: EcomSkillRecipeWorkflow): EcomSkillRecipe[] {
  const seen = new Set<string>();
  return ids.flatMap((id) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const recipe = getEcommerceSkillRecipe(id);
    if (!recipe) throw new Error(`Unknown ecommerce skill recipe: ${id}`);
    if (!recipe.workflows.includes(workflow)) throw new Error(`Ecommerce skill recipe ${id} is not available for ${workflow.toLowerCase()}`);
    return [recipe];
  });
}

/** Returns the role-aware union of the selected recipes' minimum inputs. */
export function minimumAssetsForRecipes(recipesToApply: readonly EcomSkillRecipe[]): Array<{ role: EcomSkillRecipeAssetRole; minimum: number }> {
  const minimumByRole = new Map<EcomSkillRecipeAssetRole, number>();
  for (const recipe of recipesToApply) {
    for (const requirement of recipe.requiredAssets) {
      minimumByRole.set(requirement.role, Math.max(minimumByRole.get(requirement.role) ?? 0, requirement.minimum));
    }
  }
  return [...minimumByRole].map(([role, minimum]) => ({ role, minimum }));
}

/** 人台单选时保留四个基本角度，多选沿用逐轮分配规则。 */
export function minimumRecipeShots(ids: readonly string[]): number {
  return ids.length === 1 && ids[0] === DRESS_FORM_RECIPE_ID ? MIN_DRESS_FORM_SHOTS : ids.length;
}

/** 每轮按选择顺序给每个配方分配一镜，余数优先给先选的配方。 */
export function allocateRecipeShots(ids: readonly string[], total: number) {
  return ids.map((recipeId, index) => ({
    recipeId,
    count: Math.floor(total / ids.length) + (index < total % ids.length ? 1 : 0),
  }));
}
