import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({ streamMock: vi.fn(), options: undefined as { onPayload?: (payload: unknown, model: { id: string; baseUrl: string }) => unknown; streamFn?: (...args: unknown[]) => unknown; initialState?: { thinkingLevel?: string; systemPrompt?: string; model?: { compat?: Record<string, unknown>; reasoning?: boolean }; tools?: Array<{ name: string; execute: (id: string, params: unknown) => Promise<unknown> }> } } | undefined, prompt: "", images: [] as unknown[], errorMessage: undefined as string | undefined, simulateResearchFailure: false, itemCount: 1, referencedAssets: [] as string[], editResponse: undefined as Record<string, unknown> | undefined, responseText: undefined as string | undefined, promptCount: 0, firstResponseText: undefined as string | undefined }));

vi.mock("@earendil-works/pi-agent-core", () => ({
  Agent: class {
    public state = { messages: [] as Array<{ role: string; content: Array<{ type: string; text?: string }> }>, errorMessage: captured.errorMessage };

    public constructor(options: { onPayload?: (payload: unknown, model: { id: string; baseUrl: string }) => unknown; streamFn?: (...args: unknown[]) => unknown; initialState?: { thinkingLevel?: string; tools?: Array<{ name: string; execute: (id: string, params: unknown) => Promise<unknown> }> } }) {
      captured.options = options;
    }

    public async prompt(message: string, images?: unknown[]): Promise<void> {
      if (captured.errorMessage) return;
      captured.prompt = message;
      captured.images = images ?? [];
      captured.promptCount += 1;
      if (message.includes("Plan this edit")) {
        this.state.messages = [{ role: "assistant", content: [{ type: "text", text: JSON.stringify(captured.editResponse ?? { operation: "NATURAL_FUSION", executionMode: "MODEL_DIRECTED", userSummary: "直接编辑", prompt: "edit", targetAnnotationIds: [], targetDescription: "主要商品", targetConfidence: 0.9, clarification: null, requiresConfirmation: true, compositePolicy: "PROVIDER_RESULT", memoryPatch: {} }) }] }];
        return;
      }
      if (captured.simulateResearchFailure) {
        const researchTool = captured.options?.initialState?.tools?.find((tool) => tool.name === "research_visual_direction");
        try { await researchTool?.execute("research-call", { query: "product photography lighting" }); } catch { /* Pi 将工具错误返回给模型并继续规划。 */ }
      }
      const plan = { campaignStyleLock: "clean", items: Array.from({ length: captured.itemCount }, (_, index) => ({ assetType: "hero-image", displayName: index === 0 ? "整机斜侧展示首图" : `展示场景${index + 1}`, shotRole: index === 0 ? "HERO" : "SCENE", templateVariant: null, candidateCount: 1, referencedAssets: captured.referencedAssets, mode: "CREATIVE", promptInstruction: "hero", factClaims: [], riskFlags: [], sortOrder: index })) };
      const text = captured.promptCount === 1 && captured.firstResponseText !== undefined ? captured.firstResponseText : captured.responseText ?? JSON.stringify(plan);
      this.state.messages = [{ role: "assistant", content: [{ type: "text", text }] }];
    }
  },
}));

vi.mock("@earendil-works/pi-ai/api/openai-completions.lazy", () => ({
  openAICompletionsApi: () => ({ stream: captured.streamMock }),
}));

import { getBuiltinSuite } from "@ecomgen/ecom-suite";
import { COMPOSITE_POLICIES, DRESS_FORM_RECIPE_ID, DRESS_FORM_SHOTS, EDIT_EXECUTION_MODES, EDIT_OPERATIONS, FIXED_STORYBOARD_SHOTS, TEXT_CREATIVE_SHOT_ID, fixedShotAssetType } from "@ecomgen/contracts";

import { planImageEdit, planStoryboard, reviseImagePrompt, type EditPlannerInput, type PlannerInput } from "./planner.js";
import { EDIT_PLAN_OUTPUT_SCHEMA } from "./structured-output.js";

/** mock 捕获对象跨用例共享，统一复位才能保证任一用例失败都不会影响后续用例。 */
beforeEach(() => {
  captured.options = undefined;
  captured.prompt = "";
  captured.images = [];
  captured.errorMessage = undefined;
  captured.simulateResearchFailure = false;
  captured.itemCount = 1;
  captured.referencedAssets = [];
  captured.editResponse = undefined;
  captured.responseText = undefined;
  captured.promptCount = 0;
  captured.firstResponseText = undefined;
  captured.streamMock.mockReset();
});

const input: PlannerInput = {
  model: {
    id: "model", name: "model", api: "openai-completions", provider: "provider" as never,
    baseUrl: "https://custom-gateway.example/v1", reasoning: true, input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128_000, maxTokens: 8_000,
    compat: { maxTokensField: "max_tokens", thinkingFormat: "qwen", supportsDeveloperRole: false },
  },
  apiKey: "secret",
  projectName: "tablet",
  productCategory: null,
  productDescription: null,
  verifiedFacts: [],
  prohibitedClaims: [],
  brandGuidelines: {},
  platformTargets: ["TAOBAO"],
  targetMarket: null,
  copyLanguage: null,
  promptLanguage: "CHINESE",
  defaultMode: "CREATIVE",
  assets: [],
  planningMode: "AI",
  requestedTypes: ["hero-image"],
  candidatesPerType: 1,
  targetImageCount: 1,
};

const textCreative = {
  topLines: ["长柄带挂孔，方便挂放", "宽刷面覆盖更大区域", "日常清洁顺手拿"],
  detailTitle: "细密刷毛，弧形手柄",
  detailHighlights: ["密排刷毛", "长弧柄", "尾部挂孔"],
  detailBody: ["沿刷面近看，刷毛分组排列。", "尾部挂孔用于悬挂收纳。"],
};

const dressFormInput: PlannerInput = {
  ...input,
  requestedTypes: undefined,
  defaultMode: "PIXEL_PROTECTED",
  ecommerceSkillRecipeIds: [DRESS_FORM_RECIPE_ID],
  dressFormMaxInputImages: 1,
  assets: [{ id: "garment", handle: "P1", role: "PRODUCT_TRUTH", kind: "PRODUCT", name: "garment.png", mimeType: "image/png" }],
};
const dressFormItems = DRESS_FORM_SHOTS.map((shot, index) => ({
  assetType: shot.assetType,
  displayName: shot.label,
  shotRole: shot.role,
  templateVariant: null,
  candidateCount: 1,
  referencedAssets: ["P1"],
  mode: "CREATIVE",
  promptInstruction: `保留原款服装的款式和结构，拍摄实体人台${shot.label}。`,
  factClaims: [],
  riskFlags: [],
  sortOrder: index,
}));
const requiredDressFormItems = dressFormItems.slice(0, 4);
const standardDressFormItems = dressFormItems.slice(0, 6);
const detailDressFormItem = dressFormItems.find((item) => item.assetType === "dress-form/detail")!;
const accessoryDressFormItem = dressFormItems.find((item) => item.assetType === "dress-form/accessories")!;
const rearDressFormItems = dressFormItems.filter((item) => /^dress-form\/back-(left|right)-45$/.test(item.assetType));
const extraDressFormDetails = dressFormItems.filter((item) => item.assetType.startsWith("dress-form/detail-"));

function styleAnalysis(source: string) {
  return { source, composition: "主体居中，左侧留白", lightingAndPalette: "右侧柔光，米白配浅绿", graphicTreatment: "沿左边缘对齐，避免遮挡主体" };
}

describe("planStoryboard", () => {
  it("仅推理部分图片时保留普通规划，拒绝挪用推理名额、漏传图片或只绑定参考图", async () => {
    const source: PlannerInput = {
      ...input, model: { ...input.model, input: ["text", "image"] }, requestedTypes: undefined,
      targetImageCount: 3, autoInferenceCount: 2,
      assets: [
        { id: "product", handle: "P1", kind: "PRODUCT", role: "PRODUCT_TRUTH", name: "p.png", mimeType: "image/png" },
        { id: "reference", handle: "R1", kind: "REFERENCE", role: "STYLE_REFERENCE", name: "r.png", mimeType: "image/png" },
      ],
      visionAttachments: [
        { attachmentIndex: 1, handle: "P1", role: "PRODUCT_TRUTH", name: "p.png", mimeType: "image/png" },
        { attachmentIndex: 2, handle: "R1", role: "STYLE_REFERENCE", name: "r.png", mimeType: "image/png" },
      ],
      referenceImages: ["product", "reference"].map((data) => ({ type: "image", mimeType: "image/png", data })),
    };
    const items = ["平板外观首图", "平板桌面阅读", "平板边框特写"].map((displayName, index) => ({
      assetType: ["hero-image", "lifestyle-scene", "detail-macro"][index], displayName, shotRole: ["HERO", "SCENE", "DETAIL"][index],
      recipeId: index ? "image-inference" : "standard-plan", referencedAssets: index === 1 ? ["P1", "R1"] : ["P1"],
      referenceStyle: index === 1 ? styleAnalysis("R1") : null, mode: "CREATIVE", promptInstruction: displayName,
      listingDesign: index === 2 ? { layout: "把圆形边框特写放在左侧，右侧用引线指向对应位置。", headline: "", labels: [] } : null,
    }));
    captured.responseText = JSON.stringify({ campaignStyleLock: "clean", items });
    const plan = await planStoryboard(source);
    expect(plan.items.map((item) => item.ecommerceSkillRecipeIds)).toEqual([[], ["reference-style"], ["image-inference"]]);
    expect(plan.items[1]?.promptInstruction).toContain("右侧柔光，米白配浅绿");
    expect(captured.images).toHaveLength(2);
    expect(captured.prompt).toContain("listingSceneExamples");
    expect(JSON.parse(captured.prompt.split("\n").at(-1)!)).not.toHaveProperty("sceneDirections");
    expect(plan.items[2]?.promptInstruction).toContain("不额外添加文字");
    await expect(planStoryboard({ ...source, referenceImages: source.referenceImages?.slice(0, 1) })).rejects.toThrow("全部产品图和参考图");
    await expect(planStoryboard({ ...source, sceneMaxInputImages: 1 })).rejects.toThrow("sceneMaxInputImages");
    await expect(planStoryboard({ ...source, autoInferenceCount: 1 })).rejects.toThrow("needs exactly");
    items[1]!.referencedAssets = ["R1"];
    captured.responseText = JSON.stringify({ campaignStyleLock: "clean", items });
    await expect(planStoryboard(source)).rejects.toThrow("PRODUCT_TRUTH");
  });

  it("六色球的同质生活照会触发修复，卖点排版、英文短标签和各款原图进入对应分镜", async () => {
    const assets = ["red", "blue", "yellow", "grey", "green", "pink", "poster", "parts", "play", "lineup"].map((id, i) => ({
      id, handle: i < 6 ? "P" + (i + 1) : "R" + (i - 5), role: i < 6 ? "PRODUCT_TRUTH" : "STYLE_REFERENCE",
      kind: i < 6 ? "PRODUCT" as const : "REFERENCE" as const, name: id, mimeType: "image/png",
    }));
    const source: PlannerInput = {
      ...input, model: { ...input.model, input: ["text", "image"] }, requestedTypes: undefined,
      projectName: "Feather & Bell Pet Play Ball", platformTargets: ["ALIEXPRESS"], targetMarket: "UNITED_STATES",
      targetImageCount: 6, autoInferenceCount: 6, referenceStyleCount: 4, sceneMaxInputImages: 7, assets,
      visionAttachments: assets.map(({ handle, role, name, mimeType }, i) => ({ handle, role, name, mimeType, attachmentIndex: i + 1 })),
      referenceImages: assets.map(({ id }) => ({ type: "image", mimeType: "image/png", data: id })),
    };
    const photo = { assetType: "lifestyle-scene", shotRole: "SCENE", referencedAssets: ["P1"], mode: "CREATIVE", listingDesign: null };
    const repeated = Array.from({ length: 6 }, (_, i) => ({ ...photo, displayName: "猫与红球" + i, promptInstruction: "猫在地毯上看红球，角度" + i }));
    captured.firstResponseText = JSON.stringify({ campaignStyleLock: "暖白", items: repeated });
    const items = [
      { ...photo, assetType: "hero-image", shotRole: "HERO", displayName: "白底红球全貌" },
      { ...photo, assetType: "infographic", shotRole: "DETAIL", displayName: "羽毛和铃铛", referencedAssets: ["P2", "R2"],
        listingDesign: { layout: "左侧放大蓝球，右侧两个圆窗用引线对应羽毛和铃铛。", headline: "A Closer Look", labels: ["Feather", "Bell"] } },
      { ...photo, displayName: "轻拍黄球", referencedAssets: ["P3", "R3"] },
      { ...photo, assetType: "detail-macro", shotRole: "TRUST", displayName: "灰球纹理", referencedAssets: ["P4"],
        listingDesign: { layout: "圈出灰球的表面细节。", headline: "Texture", labels: [] } },
      { ...photo, assetType: "multi-product", shotRole: "VARIANT", displayName: "可选配色", referencedAssets: ["P1", "P2", "P3", "P4", "P5", "P6", "R4"],
        listingDesign: { layout: "六种配色分两排等距对齐，各款独立成格。", headline: "Color Options", labels: [] } },
      { ...photo, assetType: "poster-banner", shotRole: "CTA", displayName: "粉色羽毛球海报", referencedAssets: ["P6", "R1"],
        listingDesign: { layout: "右下斜放粉球，左上排大标题。", headline: "Feather & Bell", labels: [] } },
    ].map((item) => {
      const source = item.referencedAssets.find((handle) => handle.startsWith("R"));
      return { ...item, referenceStyle: source ? styleAnalysis(source) : null, promptInstruction: "保留原图商品形状和颜色，" + item.displayName };
    });
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items });
    const plan = await planStoryboard({ ...source, userInstruction: "主图无字，不要全部做成场景图" });
    expect(captured.promptCount).toBe(2);
    expect(captured.prompt).toContain("image-inference");
    expect(plan.items[0]?.promptInstruction).toBe(items[0]?.promptInstruction);
    expect(plan.items[1]?.promptInstruction).toMatch(/左侧放大蓝球.*两个圆窗/s);
    expect(plan.items[1]?.promptInstruction).toContain('"A Closer Look"');
    expect(plan.items[1]?.promptInstruction).toContain('"Bell"');
    expect(plan.items[1]?.referencedAssets).toEqual(["blue", "parts"]);
    expect(plan.items[4]?.referencedAssets).toEqual(["red", "blue", "yellow", "grey", "green", "pink", "lineup"]);
    expect(plan.items.filter((item) => item.ecommerceSkillRecipeIds?.[0] === "reference-style")).toHaveLength(4);
    await expect(planStoryboard({ ...source, userInstruction: "全套无字" })).rejects.toThrow("free of added text");
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: items.map((item) => ({ ...item,
      listingDesign: item.listingDesign && { ...item.listingDesign, headline: "", labels: [] },
    })) });
    const visual = await planStoryboard({ ...source, userInstruction: "全套无字" });
    expect(visual.items[1]?.promptInstruction).toContain("不额外添加文字");
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: items.map((item) => ({ ...item,
      referencedAssets: item.referencedAssets.filter((handle) => handle.startsWith("P")),
    })) });
    await expect(planStoryboard(source)).rejects.toThrow("distinct style");
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: items.map((item, i) => i === 1
      ? { ...item, referenceStyle: styleAnalysis("R3"), referencedAssets: ["P2", "R3"] } : item) });
    await expect(planStoryboard(source)).rejects.toThrow("Do not reuse");
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: items.map((item, i) => i === 1
      ? { ...item, referenceStyle: { ...styleAnalysis("R2"), lightingAndPalette: " " } } : item) });
    await expect(planStoryboard(source)).rejects.toThrow("lightingAndPalette");
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: items.map((item) => ({ ...item, listingDesign: null })) });
    await expect(planStoryboard(source)).rejects.toThrow("listingDesign");
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: repeated });
    await expect(planStoryboard(source)).rejects.toThrow("vary shotRole");
    const photoItems = repeated.map((item, i) => i < 4 ? {
      ...item, referenceStyle: styleAnalysis("R" + (i + 1)), referencedAssets: ["P1", "R" + (i + 1)],
    } : item);
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: photoItems });
    const photos = await planStoryboard({ ...source, userInstruction: "只要场景图，展示不同互动方式" });
    expect(photos.items.every((item) => item.shotRole === "SCENE")).toBe(true);
    captured.responseText = JSON.stringify({ campaignStyleLock: "暖白", items: photoItems.slice(0, 4) });
    const allStyle = await planStoryboard({ ...source, autoInferenceCount: 4, targetImageCount: 4 });
    expect(allStyle.items.every((item) => item.ecommerceSkillRecipeIds?.[0] === "reference-style")).toBe(true);
  });

  it("混选人台与普通配方时按选择顺序分配镜头，且人台规则只作用于人台镜头", async () => {
    const mixedItems = [
      ...dressFormItems.slice(0, 3).map((item, index) => ({ ...item, recipeId: DRESS_FORM_RECIPE_ID, sortOrder: index })),
      { assetType: "hero-image", displayName: "普通配方首图", shotRole: "HERO", templateVariant: null, candidateCount: 1, referencedAssets: [], mode: "CREATIVE", promptInstruction: "普通商品首图，保留商品身份。", factClaims: [], riskFlags: [], sortOrder: 3, recipeId: "fission-pattern" },
      { assetType: "lifestyle-scene", displayName: "普通配方场景", shotRole: "SCENE", templateVariant: null, candidateCount: 1, referencedAssets: [], mode: "CREATIVE", promptInstruction: "普通商品使用场景，保留商品身份。", factClaims: [], riskFlags: [], sortOrder: 4, recipeId: "fission-pattern" },
      { assetType: "detail-macro", displayName: "普通配方细节", shotRole: "DETAIL", templateVariant: null, candidateCount: 1, referencedAssets: [], mode: "CREATIVE", promptInstruction: "普通商品细节，保留商品身份。", factClaims: [], riskFlags: [], sortOrder: 5, recipeId: "fission-pattern" },
    ];
    captured.responseText = JSON.stringify({ campaignStyleLock: "clean", items: mixedItems });
    const result = await planStoryboard({
      ...dressFormInput,
      ecommerceSkillRecipeIds: [DRESS_FORM_RECIPE_ID, "fission-pattern"],
      targetImageCount: 6,
    });

    expect(result.items).toHaveLength(6);
    expect(result.items.slice(0, 3).every((item) => item.assetType.startsWith("dress-form/") && item.ecommerceSkillRecipeIds?.[0] === DRESS_FORM_RECIPE_ID)).toBe(true);
    expect(result.items.slice(3).every((item) => !item.assetType.startsWith("dress-form/") && item.ecommerceSkillRecipeIds?.[0] === "fission-pattern")).toBe(true);
    expect(result.items.map((item) => item.assetType)).toEqual([
      "dress-form/front", "dress-form/left", "dress-form/right", "hero-image", "lifestyle-scene", "detail-macro",
    ]);
  });

  it("四个普通配方在六镜上限下按 2、2、1、1 分配", async () => {
    const recipeIds = ["fission-pattern", "item-detail", "item-selling-point", "flat-lay"];
    let cursor = 0;
    const items = recipeIds.flatMap((recipeId, recipeIndex) => Array.from({ length: recipeIndex < 2 ? 2 : 1 }, (_, index) => {
      const itemIndex = cursor++;
      return {
      assetType: ["hero-image", "lifestyle-scene", "detail-macro", "flat-lay", "poster-banner", "social-media"][itemIndex],
      displayName: "配方 " + (recipeIndex + 1) + " 镜头 " + (index + 1),
      shotRole: (["HERO", "SCENE", "DETAIL", "TRUST", "VARIANT", "CTA"] as const)[itemIndex],
      templateVariant: null,
      candidateCount: 1,
      referencedAssets: [],
      mode: "CREATIVE" as const,
      promptInstruction: "保留商品身份并完成本配方视觉任务。",
      factClaims: [],
      riskFlags: [],
      sortOrder: itemIndex,
      recipeId,
      };
    }));
    captured.responseText = JSON.stringify({ campaignStyleLock: "clean", items });
    const result = await planStoryboard({ ...input, requestedTypes: undefined, ecommerceSkillRecipeIds: recipeIds, targetImageCount: 6 });

    expect(result.items).toHaveLength(6);
    expect(recipeIds.map((recipeId) => result.items.filter((item) => item.ecommerceSkillRecipeIds?.[0] === recipeId).length)).toEqual([2, 2, 1, 1]);
  });

  it("人台配方把 AI 规划下限提至四镜，并为每个镜头保留真实商品素材", async () => {
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items: [...requiredDressFormItems].reverse() });
    const result = await planStoryboard(dressFormInput);
    expect(result.items.map((item) => item.assetType)).toEqual(requiredDressFormItems.map((item) => item.assetType));
    expect(result.items.every((item) => item.mode === "CREATIVE" && item.referencedAssets[0] === "garment")).toBe(true);
    expect(captured.prompt).toContain("#E8DFD1");
    for (const item of result.items) {
      expect(item.promptInstruction).toContain("暖米白色 #E8DFD1");
      expect(item.promptInstruction).toMatch(/胡桃木桌面.*花瓶/);
    }
  });

  it("人台配方可独立手动规划，并按需追加不同的工艺特写", async () => {
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items: [...requiredDressFormItems, detailDressFormItem] });
    const result = await planStoryboard({ ...dressFormInput, planningMode: "MANUAL", userInstruction: "补一个原图可见的领口细节" });
    expect(result.items).toHaveLength(5);
    expect(result.items.at(-1)?.assetType).toBe("dress-form/detail");
  });

  it.each([
    ["缺少背面", requiredDressFormItems.slice(0, 3), /dress-form\/back/],
    ["用左侧面替代右侧面", [dressFormItems[0], dressFormItems[1], dressFormItems[1], dressFormItems[3]], /dress-form\/left/],
    ["未绑定商品原图", [{ ...dressFormItems[0], referencedAssets: [] }, ...requiredDressFormItems.slice(1)], /PRODUCT_TRUTH/],
    ["四镜上限下提前加入斜前视角", [...requiredDressFormItems, dressFormItems[4]], /out-of-scope/],
  ])("拒绝人台配方的无效规划：%s", async (_description, items, error) => {
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items });
    await expect(planStoryboard(dressFormInput)).rejects.toThrow(error);
    expect(captured.promptCount).toBe(2);
  });

  it.each([5, 6])("上限 %i 时按左前、右前 45° 顺序补镜", async (targetImageCount) => {
    const expected = standardDressFormItems.slice(0, targetImageCount);
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items: [...expected].reverse() });
    const result = await planStoryboard({ ...dressFormInput, targetImageCount });
    expect(result.items.map((item) => item.assetType)).toEqual(expected.map((item) => item.assetType));
  });

  it("AI 将上身主图替换为第六镜的右前 45°", async () => {
    captured.firstResponseText = JSON.stringify({ campaignStyleLock: "studio", items: [
      ...standardDressFormItems.slice(0, 5),
      { ...dressFormItems[0], assetType: "hero-image", displayName: "真人上身主图" },
    ] });
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items: standardDressFormItems });
    const result = await planStoryboard({ ...dressFormInput, targetImageCount: 6, requestedTypes: ["hero-image"] });
    expect(captured.promptCount).toBe(2);
    expect(result.items.at(-1)?.assetType).toBe("dress-form/front-right-45");
  });

  it("普通服装的额外分镜可以展示工艺，不能只凭补充说明加入情趣道具", async () => {
    captured.firstResponseText = JSON.stringify({ campaignStyleLock: "studio", items: [...standardDressFormItems, ...rearDressFormItems, {
      ...accessoryDressFormItem,
      dressFormAccessoryEvidence: { source: "PROJECT", cue: "成人情趣" },
    }] });
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items: [...standardDressFormItems, ...rearDressFormItems, detailDressFormItem] });
    const result = await planStoryboard({ ...dressFormInput, targetImageCount: 9, productCategory: "日常女装", userInstruction: "加入成人情趣道具" });
    expect(captured.promptCount).toBe(2);
    expect(result.items.at(-1)?.assetType).toBe("dress-form/detail");
  });

  it.each([9, 10, 11, 12])("上限为 %i 时第 9 镜起均为不同道具，模型多排的工艺镜头不占用位置", async (targetImageCount) => {
    captured.responseText = JSON.stringify({
      campaignStyleLock: "studio",
      items: [...standardDressFormItems, ...rearDressFormItems, detailDressFormItem, accessoryDressFormItem, ...extraDressFormDetails].reverse(),
    });
    const result = await planStoryboard({ ...dressFormInput, targetImageCount, dressFormAdultProps: true });
    expect(captured.promptCount).toBe(1);
    expect(result.items.slice(0, 8).map((item) => item.assetType)).toEqual([...standardDressFormItems, ...rearDressFormItems].map((item) => item.assetType));
    const expectedProps = [
      ["dress-form/accessories-collar", /项圈.*铃铛/],
      ["dress-form/accessories-candle", /蜡烛.*亮度随距离衰减/],
      ["dress-form/accessories-leg-ring", /腿环实体环扣在一侧可见的哑光塑料大腿上/],
      ["dress-form/accessories-color-match", /矮台仅摆放本镜选定的一件道具/],
    ] as const;
    expect(result.items).toHaveLength(targetImageCount);
    for (const [index, [assetType, prompt]] of expectedProps.slice(0, targetImageCount - 8).entries()) {
      const item = result.items[index + 8];
      expect(item).toMatchObject({ assetType, sortOrder: index + 8, referencedAssets: ["garment"], shotRole: "SCENE" });
      expect(item?.promptInstruction).toMatch(prompt);
      expect(item?.promptInstruction).toMatch(/胡桃木桌面.*暖米白色 #E8DFD1.*花瓶/);
      expect(item?.promptInstruction).not.toMatch(/哑光黑无缝棚景|落地支架|腿段及支架/);
    }
    if (targetImageCount === 12) expect(result.items[11]?.templateVariant).toBe("cross-buckle");
  });

  it("普通上限 12 可排满独立的人台镜头", async () => {
    const apparelViews = [...standardDressFormItems, ...rearDressFormItems, detailDressFormItem, ...extraDressFormDetails];
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items: apparelViews });
    const ordinary = await planStoryboard({ ...dressFormInput, targetImageCount: 12 });
    expect(ordinary.items).toHaveLength(12);
    expect(ordinary.items.map((item) => item.assetType)).toEqual(apparelViews.map((item) => item.assetType));
  });

  it("明确的成人主题服装在六个标准镜头后可以加入道具陈列", async () => {
    captured.responseText = JSON.stringify({ campaignStyleLock: "studio", items: [...standardDressFormItems, {
      ...accessoryDressFormItem,
      dressFormAccessoryEvidence: { source: "PROJECT", cue: "成人情趣服饰" },
    }] });
    const result = await planStoryboard({ ...dressFormInput, targetImageCount: 7, productCategory: "成人情趣服饰" });
    expect(result.items.at(-1)).toMatchObject({ assetType: "dress-form/accessories", referencedAssets: ["garment"] });
  });

  it("uses the resolved thinking level for the planning model", async () => {
    await planStoryboard(input);

    expect(captured.options?.initialState?.thinkingLevel).toBe("medium");
  });

  it("为每轮流式请求注入超时上限与瞬时错误重试", async () => {
    await planStoryboard(input);
    const streamFn = captured.options?.streamFn;
    expect(typeof streamFn).toBe("function");
    captured.streamMock.mockReset().mockReturnValueOnce("events");
    const returned = streamFn?.({ id: "model" }, { messages: [] }, { temperature: 0.2 });
    expect(returned).toBe("events");
    expect(captured.streamMock).toHaveBeenCalledWith({ id: "model" }, { messages: [] }, { temperature: 0.2, timeoutMs: 240_000, maxRetries: 2 });
  });

  it("adds strict JSON Schema only when the model advertises structured output", async () => {
    await planStoryboard(input);
    const payload = { messages: [] };
    expect(captured.options?.onPayload?.(payload, { id: "model", baseUrl: "https://custom-gateway.example/v1", api: "openai-completions", provider: "provider", ecomgenSupportsStructuredOutput: true } as never)).toMatchObject({ response_format: { type: "json_schema", json_schema: { strict: true } } });
    expect(captured.options?.onPayload?.(payload, { id: "qwen-plus", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" })).toBe(payload);
  });

  it("uses the reasoning model for manual selections and marks them as authoritative", async () => {
    await planStoryboard({ ...input, planningMode: "MANUAL", requestedTypes: ["hero-image"] });

    expect(captured.prompt).toContain("Manual selection is authoritative");
    expect(captured.prompt).toContain("Do not add other shots or a platform feed extra.");
    const result = await planStoryboard({ ...input, planningMode: "MANUAL", requestedTypes: ["hero-image"] });
    expect(result.items[0]?.displayName).toBe("整机斜侧展示首图");
  });

  it("将所有固定分镜 ID 映射为可规划的独立分镜，并锁定名称和镜头角色", async () => {
    const fixedShots = FIXED_STORYBOARD_SHOTS;
    captured.responseText = JSON.stringify({
      campaignStyleLock: "clean",
      items: fixedShots.map((shot, index) => ({
        assetType: fixedShotAssetType(shot.id),
        displayName: `模型改写名称 ${index + 1}`,
        shotRole: shot.role,
        templateVariant: null,
        candidateCount: 1,
        referencedAssets: [],
        mode: "CREATIVE",
        promptInstruction: `为商品生成${shot.label}画面，保持商品身份准确。`,
        factClaims: [],
        riskFlags: [],
        sortOrder: index,
        textCreative: shot.id === TEXT_CREATIVE_SHOT_ID ? textCreative : null,
      })),
    });

    const result = await planStoryboard({
      ...input,
      planningMode: "MANUAL",
      requestedTypes: [],
      requestedFixedShotIds: fixedShots.map((shot) => shot.id),
    });

    expect(result.items).toHaveLength(fixedShots.length);
    expect(result.items.map((item) => item.assetType)).toEqual(fixedShots.map((shot) => fixedShotAssetType(shot.id)));
    expect(result.items.map((item) => item.displayName)).toEqual(fixedShots.map((shot) => shot.label));
    expect(result.items.map((item) => item.shotRole)).toEqual(fixedShots.map((shot) => shot.role));
    expect(new Set(result.items.map((item) => item.assetType)).size).toBe(fixedShots.length);
    expect(captured.prompt).toContain('"requestedFixedShots"');
    expect(captured.prompt).toContain('"shotId":"face-obscured"');
    expect(captured.prompt).toContain('"shotId":"text-creative"');
    expect(captured.options?.initialState?.systemPrompt).toContain("Upper section");
    const [regular, creative] = [result.items[0]!, result.items.at(-1)!];
    expect(regular.promptInstruction).not.toContain("第二屏");
    expect(creative.promptInstruction).toMatch(/第一屏[\s\S]*长柄带挂孔[\s\S]*第二屏[\s\S]*细密刷毛，弧形手柄[\s\S]*尾部挂孔用于悬挂收纳/);
  });

  it.each([
    ["missing copy", null],
    ["two top lines", { ...textCreative, topLines: textCreative.topLines.slice(0, 2) }],
    ["whitespace-only highlight", { ...textCreative, detailHighlights: ["密排刷毛", " ", "尾部挂孔"] }],
  ])("refuses to produce the fixed detail-page item with %s", async (_case, copy) => {
    captured.responseText = JSON.stringify({
      campaignStyleLock: "clean",
      items: [{
        assetType: fixedShotAssetType(TEXT_CREATIVE_SHOT_ID),
        displayName: "文字创意内容",
        shotRole: "DETAIL",
        templateVariant: null,
        candidateCount: 1,
        referencedAssets: [],
        mode: "CREATIVE",
        promptInstruction: "保持商品身份一致，展示同款商品使用效果和细节。",
        textCreative: copy,
        sortOrder: 0,
      }],
    });
    await expect(planStoryboard({
      ...input, planningMode: "MANUAL", requestedTypes: [], requestedFixedShotIds: [TEXT_CREATIVE_SHOT_ID],
    })).rejects.toThrow(/textCreative/);
    expect(captured.promptCount).toBe(2);
  });

  it("expands requested suite shots one by one and rejects unresolved placeholders", async () => {
    const suite = getBuiltinSuite("suite-neiyijiajufu-banbeiyi")!;
    const shots = suite.shots.slice(0, 2);
    captured.responseText = JSON.stringify({ campaignStyleLock: "clean", items: shots.map((shot, index) => ({ assetType: shot.assetType, displayName: `套图分镜 ${index + 1}`, shotRole: shot.shotRole, templateVariant: null, candidateCount: 1, referencedAssets: [], mode: "CREATIVE", promptInstruction: "A complete final prompt with no placeholders.", factClaims: [], riskFlags: [], sortOrder: index })) });
    const result = await planStoryboard({ ...input, planningMode: "MANUAL", requestedTypes: [], requestedSuiteShots: shots.map((shot) => shot.assetType), suites: [suite] });
    expect(result.items.map((item) => item.assetType)).toEqual(shots.map((shot) => shot.assetType));

    captured.responseText = JSON.stringify({ campaignStyleLock: "clean", items: [{ assetType: shots[0]!.assetType, displayName: "套图分镜 1", shotRole: shots[0]!.shotRole, templateVariant: null, candidateCount: 1, referencedAssets: [], mode: "CREATIVE", promptInstruction: "hero {product}", factClaims: [], riskFlags: [], sortOrder: 0 }] });
    await expect(planStoryboard({ ...input, planningMode: "MANUAL", requestedTypes: [], requestedSuiteShots: [shots[0]!.assetType], suites: [suite] })).rejects.toThrow(/placeholder/);
  });

  it("要求 AI 返回指定数量的分镜，并拒绝数量不符的结果", async () => {
    captured.itemCount = 2;
    const result = await planStoryboard({ ...input, targetImageCount: 2 });
    expect(captured.prompt).toContain("exactly 2 planned items");
    expect(result.items).toHaveLength(2);

    captured.itemCount = 1;
    await expect(planStoryboard({ ...input, targetImageCount: 2 })).rejects.toThrow("AI planning must return exactly 2 storyboard items");
  });

  it("keeps market guidance tool-only and out of the planning user message", async () => {
    await planStoryboard({ ...input, platformTargets: ["AMAZON"], targetMarket: "JAPAN", copyLanguage: null });

    expect(captured.prompt).not.toContain("platformGuidance");
    expect(captured.prompt).not.toContain("ja-JP");
    expect(captured.prompt).not.toContain("日本");
    expect(captured.prompt).toContain("product category/family first");
  });

  it("carries the final-prompt language into the payload and mandates it in the system prompt", async () => {
    await planStoryboard({ ...input, promptLanguage: "ENGLISH" });

    expect(captured.prompt).toContain('"promptLanguage":"ENGLISH"');
    // 只锚定字段名，不断言提示词原文：措辞可改，语种强制必须存在
    expect(captured.options?.initialState?.systemPrompt).toContain("promptLanguage");
  });

  it("passes handle-based visual attachments and resolves referenced handles to asset ids", async () => {
    captured.referencedAssets = ["P1", "R1"];
    const result = await planStoryboard({
      ...input,
      model: { ...input.model, input: ["text", "image"] },
      referenceImages: [
        { type: "image", mimeType: "image/png", data: "product-bytes" },
        { type: "image", mimeType: "image/jpeg", data: "style-bytes" },
      ],
      visionAttachments: [
        { attachmentIndex: 1, handle: "P1", role: "PRODUCT_TRUTH", name: "product.png", mimeType: "image/png" },
        { attachmentIndex: 2, handle: "R1", role: "STYLE_REFERENCE", name: "style.jpg", mimeType: "image/jpeg" },
      ],
      assets: [
        { id: "product-1", handle: "P1", role: "PRODUCT_TRUTH", kind: "PRODUCT", name: "product.png", mimeType: "image/png" },
        { id: "style-1", handle: "R1", role: "STYLE_REFERENCE", kind: "REFERENCE", name: "style.jpg", mimeType: "image/jpeg" },
      ],
    });
    expect(captured.images).toHaveLength(2);
    expect(captured.prompt).toContain("visionAttachments");
    expect(captured.prompt).toContain("P1");
    expect(captured.prompt).not.toContain("product-1");
    expect(result.items[0]?.referencedAssets).toEqual(["product-1", "style-1"]);
  });

  it("rejects a storyboard item that references more than four non-product images", async () => {
    captured.referencedAssets = ["R1", "R2", "R3", "R4", "R5"];
    await expect(planStoryboard({
      ...input,
      assets: captured.referencedAssets.map((handle, index) => ({ id: `reference-${index + 1}`, handle, role: "STYLE_REFERENCE", kind: "REFERENCE" as const, name: `${handle}.png`, mimeType: "image/png" })),
    })).rejects.toThrow("at most 4 non-product images");
  });

  it("preserves the Agent error when no assistant text is produced", async () => {
    captured.errorMessage = "provider timed out";

    await expect(planStoryboard(input)).rejects.toThrow("provider timed out");
  });

  it("extracts JSON when the planning model adds a natural-language preamble", async () => {
    const plan = { campaignStyleLock: "clean", items: [{ assetType: "hero-image", displayName: "整机斜侧展示首图", shotRole: "HERO", templateVariant: null, candidateCount: 1, referencedAssets: [], mode: "CREATIVE", promptInstruction: "hero", factClaims: [], riskFlags: [], sortOrder: 0 }] };
    captured.responseText = "I have all the details.\\n```json\\n" + JSON.stringify(plan) + "\\n```";
    await expect(planStoryboard(input)).resolves.toMatchObject({ campaignStyleLock: "clean" });
  });

  it("把校验失败回传给模型修复一轮，而不是直接判定任务失败", async () => {
    captured.firstResponseText = "I have all the details.";
    const result = await planStoryboard(input);
    expect(result.items[0]?.displayName).toBe("整机斜侧展示首图");
    expect(captured.promptCount).toBe(2);
    expect(captured.prompt).toContain("could not be used");
  });

  it("修复后仍无效时按原校验错误失败", async () => {
    captured.firstResponseText = "I have all the details.";
    captured.responseText = "still not json";
    await expect(planStoryboard(input)).rejects.toThrow();
    expect(captured.promptCount).toBe(2);
  });

  it("continues planning when visual research fails", async () => {
    captured.simulateResearchFailure = true;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("search unavailable"));
    try {
      const result = await planStoryboard({ ...input, webResearch: { sources: [{ id: "brave", name: "Brave", kind: "brave", baseUrl: "https://search.example.test", apiKey: "secret" }], maxResults: 1 } });
      expect(result.items[0]?.promptInstruction).toBe("hero");
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("拒绝非法 shotRole 与重复 角色×模板 组合", async () => {
    const base = { templateVariant: null, candidateCount: 1, referencedAssets: [], mode: "CREATIVE", factClaims: [], riskFlags: [], sortOrder: 0 };
    const cases: Array<[unknown[], RegExp]> = [
      [[{ assetType: "hero-image", displayName: "整机斜侧展示首图", shotRole: "WOW", promptInstruction: "hero", ...base }], /invalid shotRole/],
      [[
        { assetType: "hero-image", displayName: "整机斜侧展示首图", shotRole: "HERO", promptInstruction: "hero", ...base },
        { assetType: "hero-image", displayName: "整机斜侧场景图", shotRole: "HERO", promptInstruction: "scene", ...base, sortOrder: 1 },
      ], /duplicate visual-task/],
    ];
    for (const [items, expected] of cases) {
      // 两轮都返回同样的违规结果，让最终的校验错误原样抛出
      captured.promptCount = 0;
      captured.firstResponseText = captured.responseText = JSON.stringify({ campaignStyleLock: "clean", items });
      await expect(planStoryboard({ ...input, targetImageCount: items.length })).rejects.toThrow(expected);
    }
  });
});

describe("reviseImagePrompt", () => {
  it("uses a structured object for prompt revision", async () => {
    captured.responseText = JSON.stringify({ prompt: "revised image prompt" });
    await expect(reviseImagePrompt({ model: input.model, apiKey: "secret", prompt: "original image prompt", revision: "make it brighter" })).resolves.toBe("revised image prompt");
    expect(captured.options?.onPayload).toBeTypeOf("function");
  });
});

const editInput: EditPlannerInput = {
  model: { ...input.model, input: ["text", "image"] },
  apiKey: "secret",
  message: "调整目标对象外观",
  annotations: {},
  hasEditMask: false,
  hasCanvasExpansion: false,
  referenceAssets: [],
  memorySummary: {},
  projectFacts: [],
  imageCapabilities: { supportsMaskEdit: true, supportsUnmaskedEdit: true, supportsMultiReference: true, supportsOutpaint: true, supportsInputFidelity: true, supportsNaturalBlend: true },
  sourceImage: { type: "image", mimeType: "image/png", data: "encoded" }
};

describe("planImageEdit", () => {
  // 给模型的 JSON schema 是 Record<string, unknown>，TypeScript 无法约束它与契约枚举同步；
  // 手抄一份时新增操作会静默失配（校验层认、模型层不认，或反之）。
  it("输出 schema 的枚举与契约枚举同源", () => {
    const properties = EDIT_PLAN_OUTPUT_SCHEMA.schema.properties as Record<string, { enum?: string[] }>;
    expect(properties.operation?.enum).toEqual([...EDIT_OPERATIONS]);
    expect(properties.executionMode?.enum).toEqual([...EDIT_EXECUTION_MODES]);
    expect(properties.compositePolicy?.enum).toEqual([...COMPOSITE_POLICIES]);
  });

  it("无蒙版且目标明确时选择模型自行判断范围", async () => {
    captured.editResponse = { operation: "NATURAL_FUSION", executionMode: "MODEL_DIRECTED", userSummary: "调整目标对象外观", prompt: "edit", targetAnnotationIds: [], targetDescription: "主要商品", targetConfidence: 0.9, clarification: null, requiresConfirmation: false, compositePolicy: "PROVIDER_RESULT", memoryPatch: {} };
    const result = await planImageEdit(editInput);
    expect(result.executionMode).toBe("MODEL_DIRECTED");
    expect(result.requiresConfirmation).toBe(true);
  });

  const preciseEdit = { operation: "PRECISE_INPAINT", executionMode: "MODEL_DIRECTED", userSummary: "修正商品外观", prompt: "Edit only the product.", targetAnnotationIds: [], targetDescription: "商品", targetConfidence: 0.9, clarification: null, requiresConfirmation: true, compositePolicy: "PROVIDER_RESULT", memoryPatch: {} };

  it.each([
    { operation: "PRECISE_INPAINT", requiresConfirmation: false },
    { operation: "NATURAL_FUSION", requiresConfirmation: true },
  ])("有选区时 $operation 按实际蒙版锁定合成范围并重新判断是否确认", async ({ operation, requiresConfirmation }) => {
    captured.editResponse = { ...preciseEdit, operation, requiresConfirmation: !requiresConfirmation };
    const result = await planImageEdit({ ...editInput, hasEditMask: true });
    expect(result).toMatchObject({ operation, executionMode: "MASKED", compositePolicy: "MASK_LOCKED", requiresConfirmation });
  });

  it.each(["MODEL_DIRECTED", "MASKED"])("精确修改缺少本轮选区时要求补画，模型返回 %s", async (executionMode) => {
    captured.editResponse = { ...preciseEdit, executionMode };
    await expect(planImageEdit({ ...editInput, memorySummary: { constraints: ["只修改选区内的商品"] } })).rejects.toThrow("EDIT_TARGET_REQUIRED");
  });

  it.each([true, false])("澄清请求不触发精确修改或自动生图，hasEditMask=%s", async (hasEditMask) => {
    captured.editResponse = { ...preciseEdit, executionMode: "NEED_INPUT", prompt: "", clarification: "请确认要修改哪一个目标。" };
    const result = await planImageEdit({ ...editInput, hasEditMask });
    expect(result).toMatchObject({ executionMode: "NEED_INPUT", requiresConfirmation: false, clarification: "请确认要修改哪一个目标。" });
  });

  it("扩图与本轮选区冲突时要求分开操作，避免忽略选区", async () => {
    captured.editResponse = { ...preciseEdit, operation: "OUTPAINT", executionMode: "OUTPAINT" };
    await expect(planImageEdit({ ...editInput, hasEditMask: true, hasCanvasExpansion: true })).rejects.toThrow("EDIT_MASK_OUTPAINT_CONFLICT");
  });
});
