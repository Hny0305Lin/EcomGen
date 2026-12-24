import { createHash } from "node:crypto";
import { isSeriesTruth, seriesImageInputLimit, type ImageAspectRatio, type SeriesShot } from "@ecomgen/contracts";
import { EXTERNAL_REQUEST_STARTED, type AssetRecord, type JobRecord, type ProjectRecord } from "@ecomgen/core";
import { highInputFidelityForOpenAiImageModel } from "@ecomgen/providers";
import { generationKeyFor, outputDerivatives, type WorkerContext } from "./context.js";
import { openAiImageRequestParams, resolutionFromSnapshot } from "./image-params.js";
import { markSeriesIllustration, renderSeriesSource, renderSocialCard, seriesPrompt } from "./series-image.js";

/** 按已授权镜头快照生成一张图，原像素镜头和 AI 示意共用输出、批次和导出契约。 */
export async function executeSeriesGeneration(ctx: WorkerContext, job: JobRecord, signal: AbortSignal): Promise<void> {
  const { repository, storage, events, updateJob, throwIfCancelled } = ctx;
  throwIfCancelled(job);
  const item = job.storyboardItemId ? repository.getStoryboardItem(job.storyboardItemId) : undefined;
  const shot = job.input.series as SeriesShot;
  if (!item?.series || item.projectId !== job.projectId || shot.planJobId !== item.series.planJobId || shot.blocked) throw new Error(shot.blocked ?? "分镜与授权批次不匹配");
  const plan = repository.getJob(shot.planJobId);
  const planInput = plan?.input.referenceSeries as { project: ProjectRecord; assets: AssetRecord[]; modelId?: string; modelIdentity?: { name: string }; socialCard?: { system: "EDITORIAL" | "SWISS"; theme: "CHALK" | "SLATE" | "BERRY" | "MOSS"; pageCount: number; shotIds?: string[] } } | undefined;
  if (!planInput) throw new Error("找不到系列图的原始输入快照");
  const key = generationKeyFor(job.id, 1);
  const existing = repository.getOutputByGenerationKey(key);
  if (existing) {
    repository.updateStoryboardItem(item.id, { status: "GENERATED" });
    await events.publish(item.projectId, "output.created", { output: existing });
    return;
  }
  if (!shot.inputs.some((entry) => isSeriesTruth(entry.role))) throw new Error("此镜缺少同款商品证据");
  const hashes: Record<string, string> = {};
  const images = await Promise.all(shot.inputs.map(async (entry) => {
    const asset = repository.getAsset(entry.assetId);
    const hash = planInput.assets.find((input) => input.id === entry.assetId)?.hash;
    if (!asset || asset.projectId !== item.projectId || !hash || (isSeriesTruth(entry.role) && asset.role !== "PRODUCT_TRUTH")) throw new Error("授权素材已移除或缺少商品真值，请重新提交系列图");
    const data = await storage.read(asset.storagePath);
    if (createHash("sha256").update(data).digest("hex") !== hash) throw new Error("授权素材的内容已改变，请重新提交系列图");
    hashes[asset.id] = hash;
    return { data, filename: asset.originalName, mimeType: asset.mimeType };
  }));
  const modelInputs = shot.inputs.filter(({ role }) => role === "MODEL");
  const galleryModel = modelInputs.length && planInput.modelId
    ? { id: planInput.modelId, name: planInput.modelIdentity?.name ?? null }
    : repository.resolveModelByReferenceHashes(modelInputs.map(({ assetId }) => hashes[assetId]!));
  const resolution = resolutionFromSnapshot(job.input.imageResolution);
  const aspectRatio = (job.input.imageAspectRatio ?? item.imageAspectRatio) as ImageAspectRatio;
  const social = planInput.socialCard;
  const socialIndex = social ? Math.max(1, (social.shotIds ?? []).indexOf(shot.shotId) + 1) : item.sortOrder + 1;
  const finalPrompt = String(job.input.finalPrompt ?? "").trim();
  const compiledPrompt = shot.execution === "GENERATE" ? seriesPrompt(finalPrompt, shot, planInput.project.promptLanguage === "ENGLISH") : finalPrompt;
  throwIfCancelled(job);
  repository.updateStoryboardItem(item.id, { status: "GENERATING", compiledPrompt });
  await updateJob(job, { progress: 25 });
  let image: Buffer;
  let requestedSize = "";
  if (shot.execution === "SOURCE") {
    if (!images[0] || shot.inputs[0]?.assetId !== shot.sourceId) throw new Error("缺少已标注的商品照片");
    image = await renderSeriesSource(images[0].data, shot, aspectRatio, resolution);
  } else {
    const { provider, model } = ctx.imageModelForJob(job);
    if (images.length > seriesImageInputLimit(model)) throw new Error("生图模型的参考图能力已降低，请重新规划以检查实际用图");
    const params = openAiImageRequestParams(model.id, resolution, aspectRatio, "1024x1536", {});
    const generator = ctx.imageGeneratorFor(provider, model);
    throwIfCancelled(job);
    await updateJob(job, { providerTaskId: EXTERNAL_REQUEST_STARTED });
    const result = await generator.generate(model.imageApiKind === "gemini"
      ? { model: model.id, prompt: compiledPrompt, imageAspectRatio: aspectRatio, imageResolution: resolution, images, idempotencyKey: key, signal }
      : { model: model.id, prompt: compiledPrompt, ...params, images, inputFidelity: highInputFidelityForOpenAiImageModel(model.id), idempotencyKey: key, disableTransientRetry: true, signal });
    requestedSize = model.imageApiKind === "gemini" ? `${resolution} ${aspectRatio}` : params.size ?? "";
    // Provider 已返回，若后处理失败仍保留请求状态提示，避免用户把失败误作未计费。
    image = social
      ? result.image
      : await markSeriesIllustration(result.image, aspectRatio, shot.background);
  }
  if (social) {
    const title = shot.shotId === "cover" ? "浅色系秋冬穿搭｜镜前这样拍更利落" : item.displayName;
    image = await renderSocialCard(image, shot.background, title, socialIndex, social.pageCount, shot.execution === "GENERATE", social.system, shot.shotId);
  }
  throwIfCancelled(job);
  const stored = await storage.putOutput(item.projectId, image, "png", key);
  const { width, height } = await outputDerivatives(storage, stored.hash, image);
  throwIfCancelled(job);
  const output = repository.writeTransaction(() => {
    throwIfCancelled(job);
    const result = repository.createOutput({
      projectId: item.projectId, storyboardItemId: item.id, jobId: job.id, candidateIndex: 1,
      generationBatchId: shot.planJobId, generationKey: key, hash: stored.hash, storagePath: stored.path, width, height,
      generationSnapshot: { providerId: shot.execution === "GENERATE" ? job.providerId ?? undefined : undefined,
        modelId: shot.execution === "GENERATE" ? job.modelId ?? undefined : undefined, resolution, aspectRatio,
        size: social ? "1080x1440" : requestedSize || `${width}x${height}`, candidateIndex: 1, compiledPrompt, series: shot, assetHashes: hashes,
        inputAssets: shot.inputs.map(({ assetId, role }) => ({ id: assetId, role, hash: hashes[assetId]!, name: planInput.assets.find((asset) => asset.id === assetId)!.originalName })),
        galleryShot: { title: item.displayName, assetType: item.assetType, shotRole: item.shotRole }, galleryModel,
        revision: typeof job.input.revision === "string" ? job.input.revision : undefined },
    });
    repository.updateStoryboardItem(item.id, { status: "GENERATED" });
    repository.updateJob(job.id, { providerTaskId: null, progress: 95 });
    return result;
  });
  await events.publish(item.projectId, "output.created", { output });
}
