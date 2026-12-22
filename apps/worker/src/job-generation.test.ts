import { describe, expect, it, vi } from "vitest";
import type { EcomRepository, JobRecord, LocalAssetStore, ProjectRecord, ProviderRecord } from "@ecomgen/core";
import type { WorkerContext } from "./context.js";
import { executeGeneration } from "./job-generation.js";

type InputAsset = {
  id: string;
  role: string;
  hash: string;
  mimeType: string;
  storagePath: string;
  originalName: string;
  createdAt: string;
};

async function generateFixedShot(modelId: string, assets: InputAsset[], maxInputImages?: number) {
  const item = {
    id: "storyboard-fixed",
    projectId: "project-fixed",
    assetType: "fixed-shot/face-obscured",
    displayName: "眼罩或手机遮脸风",
    candidateCount: 1,
    imageProviderId: "provider-fixed",
    imageModelId: modelId,
    imageResolution: "1K",
    imageAspectRatio: "AUTO",
    referencedAssets: ["model-reference"],
    mode: "CREATIVE",
    promptInstruction: "Follow P1 and R1 for style. 用手机自然遮住面部，同时清楚展示商品。",
    factClaims: [],
    riskFlags: [],
    status: "CONFIRMED",
  };
  const project = { id: item.projectId } as ProjectRecord;
  const model = { id: modelId, ...(maxInputImages === undefined ? {} : { maxInputImages }), imageApiKind: "openai_images" };
  const provider = { id: "provider-fixed", models: [model] } as ProviderRecord;
  const generate = vi.fn(async (_request: { model: string; prompt: string; images?: Array<{ data: Buffer; filename: string; mimeType: string }> }) => ({ image: Buffer.from("image-bytes"), mimeType: "image/png" }));
  const repository = {
    getStoryboardItem: vi.fn(() => item),
    getStoryboard: vi.fn(() => ({ version: 1 })),
    listAssets: vi.fn(() => assets),
    resolveModelByReferenceHashes: vi.fn(() => ({ id: "gallery-model", name: "试穿模特" })),
    getOutputByGenerationKey: vi.fn(() => undefined),
    updateStoryboardItem: vi.fn(),
    createOutput: vi.fn(() => ({ id: "output-fixed" })),
  } as unknown as EcomRepository;
  const storage = {
    read: vi.fn(async () => Buffer.from("input-image-bytes")),
    putOutput: vi.fn(async () => ({ path: "outputs/fixed.png", hash: "fixed-output-hash" })),
  } as unknown as LocalAssetStore;
  const ctx = {
    repository,
    storage,
    suiteCatalog: { resolveShot: vi.fn(() => undefined) },
    events: { publish: vi.fn(async () => undefined) },
    updateJob: vi.fn(async () => undefined),
    throwIfCancelled: vi.fn(),
    projectFor: vi.fn(() => project),
    providerFor: vi.fn(() => provider),
    imageGeneratorFor: vi.fn(() => ({ generate })),
    compiledUserTemplates: vi.fn(() => []),
    reviseGenerationPrompt: vi.fn(),
  } as unknown as WorkerContext;
  const job = {
    id: "job-fixed",
    projectId: item.projectId,
    storyboardItemId: item.id,
    providerId: provider.id,
    modelId: model.id,
    input: { candidateIndex: 1 },
  } as unknown as JobRecord;

  await executeGeneration(ctx, job, new AbortController().signal);

  const output = vi.mocked(repository.createOutput).mock.calls[0]?.[0] as { generationSnapshot: { inputAssets: Array<{ id: string; name: string; role: string; hash: string }> } };
  return { request: generate.mock.calls[0]?.[0], inputAssets: output.generationSnapshot.inputAssets };
}

function inputAsset(id: string, role: string, createdAt: string): InputAsset {
  return { id, role, hash: id + "-hash", mimeType: "image/png", storagePath: "assets/" + id + ".png", originalName: id + ".png", createdAt };
}

describe("SKU 授权输入", () => {
  it.each(["替换其他款", "顺序变化", "文件变化", "过期任务"])("%s 在付费请求前被拒绝", async (reason) => {
    const assets = ["front", "back", "other", "style"].map((id) => ({
      ...inputAsset(id, id === "style" ? "STYLE_REFERENCE" : "PRODUCT_TRUTH", "2026-12-21"), projectId: "project",
    }));
    const sku = { id: "row", jobId: "current", storyboardItemId: "row", assetIds: ["front", "back"] };
    const model = { id: "gpt-image-1", imageApiKind: "openai_images", maxInputImages: 3 };
    const preflight = { providerId: "provider", modelId: model.id, imageApiKind: model.imageApiKind, assets, limit: 3 };
    const batch = { id: "batch", projectId: "project", preflight, imageResolution: "1K", imageAspectRatio: "1:1",
      sceneReferenceAssetIds: ["style"], skus: [sku] };
    const referencedAssets = reason === "替换其他款" ? ["front", "other", "style"] : reason === "顺序变化"
      ? ["back", "front", "style"] : ["front", "back", "style"];
    const item = { id: "row", projectId: "project", mode: "CREATIVE", assetType: "sku-scene", referencedAssets, promptInstruction: "studio" };
    const ctx = {
      throwIfCancelled: vi.fn(), projectFor: () => ({ id: "project" }), providerFor: () => ({ id: "provider", models: [model] }),
      repository: { getStoryboardItem: () => item, getSkuBatch: () => batch, listAssets: () => assets,
        getOutputByGenerationKey: vi.fn(), updateStoryboardItem: vi.fn() },
      storage: { read: async () => Buffer.from("changed") }, updateJob: vi.fn(), imageGeneratorFor: vi.fn(),
    } as unknown as WorkerContext;
    const job = { id: reason === "过期任务" ? "old" : "current", storyboardItemId: sku.id, providerId: preflight.providerId,
      modelId: model.id, input: { skuBatchId: batch.id, skuId: sku.id, generationBatchId: batch.id, candidateIndex: 1,
        imageResolution: batch.imageResolution, imageAspectRatio: batch.imageAspectRatio } } as unknown as JobRecord;
    await expect(executeGeneration(ctx, job, new AbortController().signal)).rejects.toThrow(/SKU/);
    expect(ctx.imageGeneratorFor).not.toHaveBeenCalled();
  });
});

describe("executeGeneration 固定分镜", () => {
  it("Seedream 5.5 按四张总容量抽取产品图和参考图，快照与请求保持一致", async () => {
    const assets = [
      inputAsset("product", "PRODUCT_TRUTH", "2026-12-11T00:00:00.000Z"),
      ...Array.from({ length: 5 }, (_, index) => inputAsset(index === 0 ? "model-reference" : "reference-" + (index + 1), "STYLE_REFERENCE", "2026-12-12T00:00:0" + index + ".000Z")),
    ];
    const { request, inputAssets } = await generateFixedShot("doubao-seedream-5-5-261028", assets, 4);

    expect(request).toMatchObject({
      model: "doubao-seedream-5-5-261028",
      prompt: expect.stringContaining("用手机自然遮住面部"),
    });
    expect(request?.images).toHaveLength(4);
    expect(request?.images?.[0]?.filename).toBe("product.png");
    expect(request?.images?.some((image) => image.filename === "model-reference.png")).toBe(true);
    expect(inputAssets).toHaveLength(4);
    expect(inputAssets.map(({ name }) => name)).toEqual(request?.images?.map(({ filename }) => filename));
    expect(inputAssets.some(({ id, role }) => id === "product" && role === "PRODUCT_TRUTH")).toBe(true);
    expect(inputAssets.some(({ role }) => role === "STYLE_REFERENCE")).toBe(true);
  });

  it("没有参考图时 Seedream 5.5 从产品图中抽取最多四张", async () => {
    const assets = Array.from({ length: 2 }, (_, index) => inputAsset("product-" + (index + 1), "PRODUCT_TRUTH", "2026-12-11T00:00:0" + index + ".000Z"));
    const { request, inputAssets } = await generateFixedShot("dola-seedream-5-5-261028", assets, 4);

    expect(request?.images).toHaveLength(2);
    expect(inputAssets).toHaveLength(2);
    expect(inputAssets.every(({ role }) => role === "PRODUCT_TRUTH")).toBe(true);
  });

  it("GPT Image 仍只使用分镜指定的参考图，不添加 Seedream 的未附带图片提示", async () => {
    const assets = [inputAsset("model-reference", "STYLE_REFERENCE", "2026-12-12T00:00:00.000Z")];
    const { request, inputAssets } = await generateFixedShot("gpt-image-1", assets);

    expect(request).toMatchObject({
      model: "gpt-image-1",
      prompt: expect.stringContaining("用手机自然遮住面部"),
      images: [{ filename: "model-reference.png" }],
    });
    expect(request?.prompt).not.toContain("are not attached");
    expect(inputAssets).toEqual([{ id: "model-reference", name: "model-reference.png", role: "STYLE_REFERENCE", hash: "model-reference-hash" }]);
  });
});
