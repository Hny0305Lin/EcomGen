import { describe, expect, it, vi } from "vitest";
import type { EcomRepository, JobRecord, LocalAssetStore, ProjectRecord, ProviderRecord } from "@ecomgen/core";
import type { WorkerContext } from "./context.js";
import { executeGeneration } from "./job-generation.js";

describe("executeGeneration 固定分镜", () => {
  it("按固定分镜 ID 解析实际模板并发出生图请求", async () => {
    const item = {
      id: "storyboard-fixed",
      projectId: "project-fixed",
      assetType: "fixed-shot/face-obscured",
      displayName: "眼罩或手机遮脸风",
      candidateCount: 1,
      imageProviderId: "provider-fixed",
      imageModelId: "gpt-image-1",
      imageResolution: "1K",
      imageAspectRatio: "AUTO",
      referencedAssets: ["model-reference"],
      mode: "CREATIVE",
      promptInstruction: "用手机自然遮住面部，同时清楚展示商品。",
      factClaims: [],
      riskFlags: [],
      status: "CONFIRMED",
    };
    const project = { id: item.projectId } as ProjectRecord;
    const model = { id: "gpt-image-1", imageApiKind: "openai_images" };
    const provider = { id: "provider-fixed", models: [model] } as ProviderRecord;
    const generate = vi.fn(async (_request: { model: string; prompt: string }) => ({ image: Buffer.from("image-bytes"), mimeType: "image/png" }));
    const repository = {
      getStoryboardItem: vi.fn(() => item),
      getStoryboard: vi.fn(() => ({ version: 1 })),
      listAssets: vi.fn(() => [{ id: "model-reference", role: "STYLE_REFERENCE", hash: "portrait-hash", mimeType: "image/png", storagePath: "assets/model.png", originalName: "model.png", createdAt: "2026-12-12T00:00:00.000Z" }]),
      resolveModelByReferenceHashes: vi.fn(() => ({ id: "gallery-model", name: "试穿模特" })),
      getOutputByGenerationKey: vi.fn(() => undefined),
      updateStoryboardItem: vi.fn(),
      createOutput: vi.fn(() => ({ id: "output-fixed" })),
    } as unknown as EcomRepository;
    const storage = {
      read: vi.fn(async () => Buffer.from("model-reference-bytes")),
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

    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]?.[0]).toMatchObject({
      model: "gpt-image-1",
      prompt: expect.stringContaining("用手机自然遮住面部"),
    });
    expect(repository.createOutput).toHaveBeenCalledWith(expect.objectContaining({
      generationSnapshot: expect.objectContaining({
        inputAssets: [{ id: "model-reference", name: "model.png", role: "STYLE_REFERENCE", hash: "portrait-hash" }],
        galleryModel: { id: "gallery-model", name: "试穿模特" },
      }),
    }));
  });
});
