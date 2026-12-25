import type { JobRecord } from "@ecomgen/core";
import type { CopywritingTarget } from "@ecomgen/contracts";
import { LISTING_PLATFORMS, isSeriesTruth, type ReferenceSeriesInput } from "@ecomgen/contracts";
import type { ListingPlatform } from "@ecomgen/contracts";
import { writeCopywriting, writeListingCopy } from "@ecomgen/agent";
import { buildReasoningModel } from "@ecomgen/providers";
import { assignImageHandles, imageHandle, selectVisionAssets } from "./visual-assets.js";
import type { WorkerContext } from "./context.js";

/** 花型 Listing 文案：看图写跨境标题/tags/描述；结果存 pattern_listing_results，不进项目域。 */
export async function executePatternListing(ctx: WorkerContext, job: JobRecord): Promise<void> {
  const { repository, storage, secrets, updateJob, throwIfCancelled, providerFor, cachedCompressForVision } = ctx;
  throwIfCancelled(job);
  const input = job.input as { patternId?: unknown; platform?: unknown; sellingPoints?: unknown; mustIncludeWords?: unknown; bannedWords?: unknown };
  const pattern = repository.getPattern(typeof input.patternId === "string" ? input.patternId : "");
  if (!pattern?.storagePath) throw new Error("Pattern artwork is missing for this listing job");
  const platform = typeof input.platform === "string" && (LISTING_PLATFORMS as readonly string[]).includes(input.platform) ? (input.platform as ListingPlatform) : null;
  if (!platform) throw new Error("Listing job has an invalid platform");
  const provider = providerFor(job.providerId);
  const model = provider.models.find((candidate) => candidate.id === job.modelId);
  if (!model) throw new Error("Configured reasoning model no longer exists in its provider");
  if (!model.supportsVision) throw new Error("Selected reasoning model must support Vision for listing copy");
  await updateJob(job, { progress: 25 });
  const original = await storage.read(pattern.storagePath);
  const attachment = await cachedCompressForVision(original, pattern.fileHash ?? undefined);
  const result = await writeListingCopy({
    model: buildReasoningModel({ providerId: provider.id, modelId: model.id, baseUrl: provider.baseUrl, protocol: provider.reasoningProtocol, supportsVision: model.supportsVision, supportsThinking: model.supportsThinking, supportsStructuredOutput: model.supportsStructuredOutput }),
    apiKey: secrets.decrypt(provider.encryptedApiKey),
    platform,
    patternName: pattern.name,
    category: null,
    sellingPoints: typeof input.sellingPoints === "string" && input.sellingPoints.trim() ? input.sellingPoints.trim() : null,
    mustIncludeWords: typeof input.mustIncludeWords === "string" && input.mustIncludeWords.trim() ? input.mustIncludeWords.trim() : null,
    bannedWords: typeof input.bannedWords === "string" && input.bannedWords.trim() ? input.bannedWords.trim() : null,
    patternImages: [{ type: "image", mimeType: attachment.mimeType, data: attachment.data.toString("base64") }],
  });
  throwIfCancelled(job);
  repository.savePatternListingResult({ jobId: job.id, patternId: pattern.id, platform, copy: result });
  await updateJob(job, { progress: 90 });
}

export async function executeCopywriting(ctx: WorkerContext, job: JobRecord): Promise<void> {
  const { repository, secrets, updateJob, throwIfCancelled, projectFor, providerFor, visionImageContents } = ctx;
  // LISTING 由花型工坊发起、不绑定项目：走独立的看图写文案分支，复用 COPYWRITE 的队列与推理链路。
  if (job.input.target === "LISTING") return executePatternListing(ctx, job);
  throwIfCancelled(job);
  const project = projectFor(job);
  const provider = providerFor(project.reasoningProviderId);
  const model = provider.models.find((candidate) => candidate.id === project.reasoningModelId);
  if (!model) throw new Error("Configured reasoning model no longer exists in its provider");
  if (!model.supportsVision) throw new Error("Selected reasoning model must support Vision for AI copywriting");
  const projectAssets = repository.listAssets(project.id);
  const requestedSkuImages = Array.isArray(job.input.skuImages)
    ? job.input.skuImages.filter((item): item is { rowIndex: number; assetIds: string[] } =>
      Boolean(item) && typeof item === "object" && Number.isInteger((item as Record<string, unknown>).rowIndex) && Array.isArray((item as Record<string, unknown>).assetIds),
    )
    : undefined;
  let assets = selectVisionAssets(projectAssets);
  const socialSources = job.input.socialSources as ReferenceSeriesInput["sources"] | undefined;
  const socialCopy = job.input.target === "XIAOHONGSHU";
  if (socialSources) {
    // 分镜帮写不接收文案截图，写文案也不需要模特、姿态或布景参考。
    assets = socialSources.flatMap(({ assetId, role }) => {
      if (!isSeriesTruth(role) && !(socialCopy && role === "COPY")) return [];
      const asset = projectAssets.find(entry => entry.id === assetId);
      if (!asset?.mimeType.startsWith("image/") || asset.role !== (role === "COPY" ? "STYLE_REFERENCE" : "PRODUCT_TRUTH")) {
        throw new Error("图文素材已移除或用途发生改变，请重新提交");
      }
      return [asset];
    });
  }
  if (requestedSkuImages?.length) {
    const byId = new Map(projectAssets.map((asset) => [asset.id, asset]));
    const seen = new Set<string>();
    const selected = requestedSkuImages.flatMap((row) => row.assetIds.map((assetId) => {
      const asset = byId.get(assetId);
      if (!asset || !asset.mimeType.startsWith("image/") || asset.role !== "PRODUCT_TRUTH") throw new Error("SKU AI 只能使用当前项目的商品真值图");
      if (seen.has(asset.id)) return undefined;
      seen.add(asset.id);
      return asset;
    }).filter((asset): asset is typeof projectAssets[number] => Boolean(asset)));
    if (!selected.length) throw new Error("SKU AI 至少需要一张商品真值图");
    assets = selected;
  }
  if (!assets.some((asset) => asset.role === "PRODUCT_TRUTH")) throw new Error("AI copywriting requires at least one product image");
  const target = job.input.target;
  const userInstruction = typeof job.input.userInstruction === "string" ? job.input.userInstruction : undefined;
  const skuCategory = typeof job.input.skuCategory === "string" ? job.input.skuCategory : undefined;
  const skuComposition = typeof job.input.skuComposition === "string" ? job.input.skuComposition : undefined;
  const skuRows = Array.isArray(job.input.skuRows)
    ? job.input.skuRows.filter((row): row is { name: string; variant: string } =>
      Boolean(row) && typeof row === "object" && typeof (row as Record<string, unknown>).name === "string" && typeof (row as Record<string, unknown>).variant === "string",
    )
    : undefined;
  if (target !== "PRODUCT_DESCRIPTION" && target !== "PLANNING_INSTRUCTION" && target !== "SKU_BATCH" && target !== "SKU_CLASSIFY" && target !== "XIAOHONGSHU") throw new Error("Copywriting job has an invalid target");
  await updateJob(job, { progress: 25 });
  const visualAttachments = await visionImageContents(assets);
  const imageHandles = assignImageHandles(assets);
  const skuImages = requestedSkuImages?.map((row) => ({ rowIndex: row.rowIndex, handles: row.assetIds.map((assetId) => imageHandle(imageHandles, assetId)) }));
  const result = await writeCopywriting({
    target: target as CopywritingTarget,
    model: buildReasoningModel({ providerId: provider.id, modelId: model.id, baseUrl: provider.baseUrl, protocol: provider.reasoningProtocol, supportsVision: model.supportsVision, supportsThinking: model.supportsThinking, supportsStructuredOutput: model.supportsStructuredOutput }),
    apiKey: secrets.decrypt(provider.encryptedApiKey),
    projectName: project.name,
    productCategory: project.category,
    productDescription: project.productDescription,
    verifiedFacts: project.verifiedFacts,
    prohibitedClaims: project.prohibitedClaims,
    platformTargets: project.platformTargets,
    targetMarket: project.targetMarket,
    copyLanguage: project.copyLanguage,
    userInstruction,
    skuCategory,
    skuComposition,
    skuRows,
    skuImages,
    assets: assets.map((asset) => ({ handle: imageHandle(imageHandles, asset.id), role: socialSources && asset.role === "STYLE_REFERENCE" ? "COPY_REFERENCE" : asset.role, name: asset.originalName, mimeType: asset.mimeType })),
    referenceImages: visualAttachments,
  });
  throwIfCancelled(job);
  repository.saveCopywritingResult({ jobId: job.id, projectId: project.id, target: result.target, content: result.content });
  await updateJob(job, { progress: 90 });
}
