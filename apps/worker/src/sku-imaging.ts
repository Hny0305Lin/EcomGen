import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  isGptImageModel,
  skuRatioUnits,
  supportsArbitraryImageSize,
  type ImageAspectRatio,
  type ImageResolution,
  type SkuBatch,
  type SkuBatchSku,
  type SkuProcessing,
} from "@ecomgen/contracts";
import { EXTERNAL_REQUEST_STARTED, type JobRecord, type SkuDerivation } from "@ecomgen/core";
import { createSegmentationProvider } from "@ecomgen/providers";
import { mimeForStoragePath, type WorkerContext } from "./context.js";
import { assertSameDimensions, compositeMaskedEdit, providerMaskFor } from "./edit-imaging.js";
import { decodeRgba, normalizeMask, maskHasForeground, pngFromRgba } from "./mask-utils.js";
import { multiplyAlpha } from "./layer-composite.js";

type Picture = { data: Buffer; filename: string; mimeType: string };
type Plan = {
  images: Picture[];
  prompt: string;
  mask?: Picture;
  protection: SkuProcessing["protection"];
  finish?: (generated: Buffer) => Promise<Buffer>;
};

/** 可变尺寸的 GPT 模型按最简比例取整，固定尺寸和 Seedream 继续使用各自的官方档位。 */
export function skuRequestSize(model: string, resolution: ImageResolution, ratio: ImageAspectRatio, fallback: string) {
  const units = skuRatioUnits(ratio);
  if (!units || !isGptImageModel(model) || !supportsArbitraryImageSize(model)) return fallback;
  const [w, h] = units;
  const pixels = resolution === "1K" ? 1024 ** 2 : resolution === "2K" ? 2560 * 1440 : 3840 * 2160;
  const scale = 16 * Math.floor(Math.min(3840 / Math.max(w, h), Math.sqrt(pixels / (w * h))) / 16);
  return w * scale + "x" + h * scale;
}

/** 文件落盘前实测方向与宽高。只在原画布外补边，不裁切或非等比缩放商品。 */
export async function finishSkuImage(generated: Buffer, ratio: ImageAspectRatio, plan?: Plan) {
  const raw = await sharp(generated).rotate().png().toBuffer({ resolveWithObject: true });
  const original = plan?.finish ? await plan.finish(raw.data) : raw.data;
  const { width, height } = await sharp(original).metadata();
  const units = skuRatioUnits(ratio);
  const [w, h] = units ?? [width, height];
  const scale = Math.ceil(Math.max(width / w, height / h));
  const dx = w * scale - width,
    dy = h * scale - height;
  const left = Math.floor(dx / 2),
    top = Math.floor(dy / 2);
  if (w * scale * h * scale > 100_000_000) throw new Error("SKU 补边画布过大，请缩小原图");
  const image =
    dx || dy
      ? await sharp(original)
          .extend({ left, top, right: dx - left, bottom: dy - top, extendWith: "copy" })
          .png()
          .toBuffer()
      : original;
  const final = await sharp(image).metadata();
  if (final.width * h !== final.height * w) throw new Error("SKU 成品比例校验失败");
  const processing: SkuProcessing = {
    providerWidth: raw.info.width,
    providerHeight: raw.info.height,
    padded: Boolean(dx || dy),
    protection: plan?.protection ?? "REFERENCE",
  };
  return { image, mimeType: "image/png", width: final.width, height: final.height, processing };
}

function bounds(mask: Buffer, width: number, height: number) {
  let left = width,
    top = height,
    right = -1,
    bottom = -1;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]! > 8) {
      const x = i % width,
        y = Math.floor(i / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  if (right < left) throw new Error("未找到主体，请检查原图或分割部位");
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** 画笔和保护笔在透明底上绘制，白色笔迹的透明度才是选区权重。 */
async function brush(source: Buffer, bytes: Buffer) {
  await assertSameDimensions(source, bytes);
  const meta = await sharp(bytes).metadata();
  if (meta.format !== "png" || !meta.hasAlpha) throw new Error("请重新涂抹并提交透明 PNG 选区");
  return sharp(bytes).extractChannel("alpha").raw().toBuffer();
}

/** 所有原件都要核对批次来源和摘要。付费分割与生成共享任务的外部请求保护。 */
export async function prepareSkuPlan(
  ctx: WorkerContext,
  job: JobRecord,
  batch: SkuBatch,
  row: SkuBatchSku,
  derivation: SkuDerivation,
  products: Picture[],
  nativeMask: boolean,
  signal: AbortSignal,
): Promise<Plan> {
  const { source, segmentation } = derivation;
  const from = batch.skus.find((s) => s.id === source.skuId);
  const output = source.outputId ? ctx.repository.getOutput(source.outputId) : undefined;
  const asset = source.assetId
    ? ctx.repository.listAssets(batch.projectId).find((a) => a.id === source.assetId)
    : undefined;
  if (
    !from ||
    (source.kind === "TEMPLATE" && (!output || from.id === row.id)) ||
    (source.outputId
      ? !output ||
        output.projectId !== batch.projectId ||
        output.storyboardItemId !== from.id ||
        output.generationSnapshot?.skuBatchId !== batch.id ||
        output.generationSnapshot.skuId !== from.id
      : !asset ||
        !from.assetIds.includes(asset.id) ||
        asset.role !== "PRODUCT_TRUTH" ||
        !batch.preflight.assets.some((a) => a.id === asset.id && a.hash === source.hash))
  )
    throw new Error("SKU 来源不属于此批次");
  async function verified(path: string, hash?: string) {
    const bytes = await ctx.storage.read(path);
    if (createHash("sha256").update(bytes).digest("hex") !== hash) throw new Error("SKU 来源或选区文件已变化");
    return bytes;
  }
  const bytes = await verified((output ?? asset)!.storagePath, source.hash);
  const base = await sharp(bytes).rotate().ensureAlpha().png().toBuffer();
  const { width, height } = await sharp(base).metadata();
  const png = (data: Buffer, filename: string) => ({ data, filename, mimeType: "image/png" });
  const grey = (data: Buffer) =>
    sharp(data, { raw: { width, height, channels: 1 } })
      .png()
      .toBuffer();
  const label =
    "SKU code: " +
    row.skuCode +
    ". No overlaid identifiers or added text. Commercial photograph, fully clothed adults only. ";
  async function segment(image: Buffer, textPrompt: string) {
    if (!segmentation || segmentation.modelId !== source.segmentationModelId)
      throw new Error("请选择分割模型或手动涂抹部位");
    const provider = ctx.providerFor(segmentation.providerId);
    const { protocol, modelId } = segmentation;
    if (!provider.models.some((m) => m.id === modelId && m.segmentationProtocol === protocol))
      throw new Error("分割模型已变化");
    if (protocol === "seedream_layerize" || protocol === "gemini_layerize") throw new Error("请选择单主体分割模型");
    const segmenter = createSegmentationProvider(protocol, {
      baseUrl: provider.baseUrl,
      apiKey: ctx.secrets.decrypt(provider.encryptedApiKey),
    });
    ctx.throwIfCancelled(job);
    await ctx.updateJob(job, { providerTaskId: EXTERNAL_REQUEST_STARTED });
    const { mask } = await segmenter.segment({
      imageUrl: "data:image/png;base64," + image.toString("base64"),
      textPrompt,
      modelPath: protocol === "fal" && modelId.includes("/") ? modelId : undefined,
      box: undefined,
      signal,
    });
    ctx.throwIfCancelled(job);
    const size = await sharp(image).metadata();
    const pixels = await normalizeMask(mask, size.width, size.height);
    if (!maskHasForeground(pixels) || !pixels.some((n) => n < 8))
      throw new Error("未得到有效局部选区，请重新描述或手动涂抹");
    return Buffer.from(pixels.map((n) => (n < 9 ? 0 : n)));
  }
  if (source.kind === "LOCAL") {
    if (!source.message || (!derivation.maskPath && !source.part)) throw new Error("请明确修改哪个部位");
    const selection = derivation.maskPath
      ? await brush(base, await verified(derivation.maskPath, source.maskHash))
      : await segment(base, source.part!);
    if (derivation.protectPath) {
      const protect = await brush(base, await verified(derivation.protectPath, source.protectHash));
      for (let i = 0; i < selection.length; i++) if (protect[i]) selection[i] = 0;
    }
    if (!maskHasForeground(selection)) throw new Error("有效选区为空，请重新涂抹");
    const mask = await grey(selection);
    const region = bounds(selection, width, height);
    const box = [
      region.left / width,
      region.top / height,
      (region.left + region.width) / width,
      (region.top + region.height) / height,
    ].map((n) => n.toFixed(4));
    const prompt =
      label +
      "Keep the source framing and every product detail. Edit only the selected part (normalized left, top, right, bottom: " +
      box.join(", ") +
      "). For string lights coordinate bulb color, emitted light and halos within the selection only. Never recolor surrounding ambient light or untouched surfaces. Part: " +
      (source.part || "painted area") +
      ". Request: " +
      source.message;
    return {
      prompt,
      images: [png(base, "source.png")],
      protection: "MASK_LOCKED",
      mask: nativeMask ? png(await providerMaskFor(base, mask), "mask.png") : undefined,
      finish: (generated) => compositeMaskedEdit(base, generated, mask),
    };
  }
  const product = await sharp(products[0]!.data).rotate().ensureAlpha().png().toBuffer();
  const { width: pw, height: ph } = await sharp(product).metadata();
  const alpha = await sharp(product).extractChannel("alpha").raw().toBuffer();
  const templateAlpha = await sharp(base).extractChannel("alpha").raw().toBuffer();
  // 少量透明噪点不构成可靠的抠图，避免把整张不透明背景一起贴入模板。
  const transparent = (a: Buffer) => {
    let clear = 0;
    for (const value of a) if (!value) clear++;
    return clear >= a.length * 0.02 && maskHasForeground(a);
  };
  if (!segmentation && !transparent(alpha)) {
    return {
      images: [
        ...products,
        {
          data: bytes,
          filename: "template." + output!.storagePath.split(".").pop(),
          mimeType: mimeForStoragePath(output!.storagePath),
        },
      ],
      protection: "REFERENCE",
      prompt:
        label +
        "Images 1 through " +
        products.length +
        " are the ONLY PRODUCT TRUTH for " +
        row.name +
        " (" +
        (row.variant ?? "") +
        "). Preserve its exact outline, aspect, construction, color, markings, material, and every part. Never reshape, squash, stretch or copy the template product. The last image is a SCENE TEMPLATE ONLY. Replace its product entirely. Match background, perspective, camera angle, light, shadows and composition. Match position, orientation and coverage by uniform scaling only. Target geometry takes priority over framing.",
    };
  }
  const targetMask = transparent(alpha) ? alpha : await segment(product, row.name);
  const sceneMask = transparent(templateAlpha)
    ? templateAlpha
    : segmentation
      ? await segment(base, from.name)
      : undefined;
  const crop = bounds(targetMask, pw, ph);
  const frame = sceneMask
    ? bounds(sceneMask, width, height)
    : { left: width * 0.1, top: height * 0.1, width: width * 0.8, height: height * 0.8 };
  const cutout = transparent(alpha)
    ? product
    : await pngFromRgba(multiplyAlpha(await decodeRgba(product, pw, ph), targetMask), pw, ph);
  const placed = await sharp(cutout)
    .extract(crop)
    .resize(Math.max(1, Math.round(frame.width)), Math.max(1, Math.round(frame.height)), { fit: "inside" })
    .png()
    .toBuffer({ resolveWithObject: true });
  const left = Math.max(0, Math.round(frame.left + (frame.width - placed.info.width) / 2));
  const top = Math.max(0, Math.round(frame.top + (frame.height - placed.info.height) / 2));
  const prompt =
    label +
    "Use this SCENE TEMPLATE to create an empty background plate. Remove only the main product (" +
    from.name +
    ") and fill in its background. Preserve the exact camera, lighting, perspective, props, composition and contact shadow. Leave the product space empty for compositing. No new products.";
  return {
    images: [png(base, "template.png")],
    prompt,
    protection: "CUTOUT",
    mask: nativeMask && sceneMask ? png(await providerMaskFor(base, await grey(sceneMask)), "subject.png") : undefined,
    finish: async (generated) => {
      const plate = await sharp(generated).resize(width, height, { fit: "cover" }).png().toBuffer();
      const background = sceneMask ? await compositeMaskedEdit(base, plate, await grey(sceneMask)) : plate;
      return sharp(background)
        .composite([{ input: placed.data, left, top }])
        .png()
        .toBuffer();
    },
  };
}
