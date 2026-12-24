import * as providers from "@ecomgen/providers";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import type { JobRecord, SkuDerivation } from "@ecomgen/core";
import type { SkuBatch, SkuBatchSku } from "@ecomgen/contracts";
import type { WorkerContext } from "./context.js";
import { finishSkuImage, prepareSkuPlan, skuRequestSize } from "./sku-imaging.js";

const picture = (width: number, height: number, background: string) =>
  sharp({ create: { width, height, channels: 4, background } })
    .png()
    .toBuffer();
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const model = "gpt-image-2";

describe("SKU 出图比例", () => {
  for (const ratio of ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const) {
    it(ratio + " 真实文件与可变模型请求均符合比例", async () => {
      const [w, h] = ratio.split(":").map(Number) as [number, number];
      const source = await picture(47, 39, "green");
      const { image } = await finishSkuImage(source, ratio);
      const { width, height } = await sharp(image).metadata();
      expect(width * h).toBe(height * w);
      expect(width).toBeGreaterThanOrEqual(47);
      expect(height).toBeGreaterThanOrEqual(39);
      const [x, y] = skuRequestSize(model, "1K", ratio, "fallback").split("x").map(Number) as [number, number];
      expect(x * h).toBe(y * w);
      expect((x % 16) + (y % 16)).toBe(0);
    });
  }
});

async function fixture(product: Buffer) {
  const bytes = await picture(120, 100, "yellow");
  const source = { id: "from", skuCode: "OLD" };
  const target = { id: "to", skuCode: "NEW", name: "目标外壳" } as SkuBatchSku;
  const batch = { id: "batch", projectId: "p", skus: [source, target] } as SkuBatch;
  const ctx = {
    storage: { read: async () => bytes },
    repository: {
      getOutput: () => ({
        storagePath: "origin.png",
        projectId: "p",
        storyboardItemId: source.id,
        generationSnapshot: { skuBatchId: batch.id, skuId: source.id },
      }),
    },
    throwIfCancelled: vi.fn(),
  } as unknown as WorkerContext;
  const derivation: SkuDerivation = {
    source: {
      skuId: source.id,
      skuCode: source.skuCode,
      hash: hash(bytes),
      outputId: "historical",
      kind: "TEMPLATE",
      runId: "run",
    },
  };
  const inputs = [product, await picture(12, 12, "blue")].map((data, i) => ({
    data,
    filename: i + ".png",
    mimeType: "image/png",
  }));
  const plan = await prepareSkuPlan(
    ctx,
    {} as JobRecord,
    batch,
    target,
    derivation,
    inputs,
    true,
    new AbortController().signal,
  );
  return { plan, bytes, inputs };
}

it("不透明原图按本款原图顺序附上历史模板，不混入其他商品", async () => {
  const { plan, bytes, inputs } = await fixture(await picture(30, 50, "red"));
  expect(plan.protection).toBe("REFERENCE");
  expect(plan.images.map((i) => hash(i.data))).toEqual([...inputs.map((i) => hash(i.data)), hash(bytes)]);
  expect(plan.prompt).toContain("SCENE TEMPLATE ONLY");
});

it("细长商品按原始宽高比覆盖背景，模板无法替换或拉伸主体", async () => {
  const product = await sharp(await picture(30, 50, "transparent"))
    .composite([{ input: await picture(10, 40, "red"), left: 10, top: 5 }])
    .png()
    .toBuffer();
  const { plan } = await fixture(product);
  expect(plan.protection).toBe("CUTOUT");
  const { image } = await finishSkuImage(await picture(120, 100, "blue"), "AUTO", plan);
  const raw = await sharp(image).ensureAlpha().raw().toBuffer();
  const red = (x: number, y: number) => raw[(y * 120 + x) * 4] === 255;
  expect(red(50, 10)).toBe(true);
  expect(red(69, 89)).toBe(true);
  expect(red(49, 10)).toBe(false);
  expect(red(70, 89)).toBe(false);
});

it("文字指定修改部位时只合成分割蒙版内的像素，空选区拒绝出图", async () => {
  const data = await picture(12, 10, "red");
  const selection = Buffer.alloc(120);
  selection[23] = 255;
  const segment = vi
    .fn()
    .mockImplementation(async () => ({ mask: { data: selection, width: 12, height: 10, mimeType: "raw/gray8" } }));
  const spy = vi
    .spyOn(providers, "createSegmentationProvider")
    .mockReturnValue({ segment } as unknown as ReturnType<typeof providers.createSegmentationProvider>);
  try {
    const row = { id: "row", skuCode: "A", assetIds: ["img"] } as SkuBatchSku;
    const ctx = {
      storage: { read: async () => data },
      repository: { listAssets: () => [{ id: "img", role: "PRODUCT_TRUTH", storagePath: "original.png" }] },
      secrets: { decrypt: () => "mock" },
      providerFor: () => ({ models: [{ id: "sam", segmentationProtocol: "fal" }] }),
      throwIfCancelled: vi.fn(),
      updateJob: vi.fn(),
    } as unknown as WorkerContext;
    const batch = {
      projectId: "project",
      skus: [row],
      preflight: { assets: [{ id: "img", hash: hash(data) }] },
    } as SkuBatch;
    const derivation: SkuDerivation = {
      source: {
        kind: "LOCAL",
        skuId: "row",
        skuCode: "A",
        assetId: "img",
        hash: hash(data),
        part: "杯盖",
        message: "改成蓝色",
        segmentationModelId: "sam",
        runId: "run",
      },
      segmentation: { providerId: "provider", modelId: "sam", protocol: "fal" },
    };
    const plan = () =>
      prepareSkuPlan(ctx, {} as JobRecord, batch, row, derivation, [], false, new AbortController().signal);
    const first = await plan();
    expect(segment).toHaveBeenCalledWith(expect.objectContaining({ textPrompt: "杯盖" }));
    const result = await finishSkuImage(await picture(12, 10, "blue"), "AUTO", first);
    const pixels = await sharp(result.image).ensureAlpha().raw().toBuffer();
    for (let i = 0; i < 120; i++) expect(pixels[i * 4 + 2]).toBe(i === 23 ? 255 : 0);
    selection.fill(0);
    await expect(plan()).rejects.toThrow("未得到有效局部选区");
  } finally {
    spy.mockRestore();
  }
});
