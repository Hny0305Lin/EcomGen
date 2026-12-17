import type { JobRecord } from "@ecomgen/core";
import { EXTERNAL_REQUEST_STARTED } from "@ecomgen/core";
import { DEFAULT_DRESS_FORM_COLOR_MATCH_PROP, DRESS_FORM_ASPECT_RATIO, DRESS_FORM_COLOR_MATCH_VIEW, dressFormColorMatchProp, dressFormShotFromAssetType, fixedShotFromAssetType, imageModelInputLimit, isSeedream55Model, resolveOpenAiImageSize, supportsOpenAiImageOutputFormat, supportsOpenAiImageQuality, updateDressFormColorMatchTitle } from "@ecomgen/contracts";
import type { ImageAspectRatio, ImageResolution } from "@ecomgen/contracts";
import { dressFormGenerationDirection, getTemplate, updateDressFormColorMatchPrompt } from "@ecomgen/ecom-skill";
import { highInputFidelityForOpenAiImageModel } from "@ecomgen/providers";
import { assertPixelProtectedInputs, selectGenerationAssets, withGenerationAssetRoles, assignImageHandles } from "./visual-assets.js";
import { extensionForMime, generationKeyFor, outputDerivatives } from "./context.js";
import { openAiImageRequestParams, normalizeOutputFormat, outputFormatFromSnapshot, qualityFromSnapshot, resolutionFromSnapshot } from "./image-params.js";
import type { WorkerContext } from "./context.js";

export async function executeGeneration(ctx: WorkerContext, job: JobRecord, signal: AbortSignal): Promise<void> {
  const { repository, storage, suiteCatalog, events, updateJob, throwIfCancelled, projectFor, providerFor, imageGeneratorFor, compiledUserTemplates, reviseGenerationPrompt } = ctx;
  throwIfCancelled(job);
  if (!job.storyboardItemId) throw new Error("Generation job has no storyboard item");
  const project = projectFor(job); const item = repository.getStoryboardItem(job.storyboardItemId); if (!item || item.projectId !== project.id) throw new Error("Storyboard item is missing or belongs to another project");
  const providerId = job.providerId ?? item.imageProviderId;
  const modelId = job.modelId ?? item.imageModelId;
  if (!providerId || !modelId) throw new Error("该项目尚未选择生图模型（Provider 可能已被删除），请在项目设置中重新选择");
  const provider = providerFor(providerId); const model = provider.models.find((candidate) => candidate.id === modelId); if (!model) throw new Error("Configured image model no longer exists in its provider"); if (model.imageApiKind !== "openai_images" && model.imageApiKind !== "gemini") throw new Error("Selected image model has no executable image API");
  const storyboard = repository.getStoryboard(project.id); if (!storyboard) throw new Error("Storyboard is missing");
  const dressFormShot = dressFormShotFromAssetType(item.assetType);
  const colorMatchProp = dressFormShot?.view === DRESS_FORM_COLOR_MATCH_VIEW
    ? dressFormColorMatchProp(job.input.dressFormColorMatchProp ?? item.templateVariant) ?? DEFAULT_DRESS_FORM_COLOR_MATCH_PROP
    : undefined;
  const fixedShot = fixedShotFromAssetType(item.assetType);
  const template = dressFormShot ? undefined : getTemplate(fixedShot?.template ?? item.assetType) ?? compiledUserTemplates().find((userTemplate) => userTemplate.id === item.assetType);
  const suiteShot = template || dressFormShot ? undefined : suiteCatalog.resolveShot(item.assetType);
  if (!template && !suiteShot && !dressFormShot) throw new Error(`分镜引用的模板或套图分镜不存在或已被删除（${item.assetType}），无法生成；请删除该分镜或重新规划`);
  const supportsImageReference = template ? template.supports_image_reference : suiteShot?.shot.supportsImageReference !== false;
  const fallbackDefaultSize = template ? template.defaultSize : "1024x1536";
  const projectAssets = repository.listAssets(project.id);
  const candidateIndex = typeof job.input.candidateIndex === "number" ? job.input.candidateIndex : 1;
  const generationKey = generationKeyFor(job.id, candidateIndex);
  // Seedream 5.5 的四图额度包含商品图；渠道声明更低容量时继续遵守该容量。
  const inputLimit = isSeedream55Model(model.id) ? imageModelInputLimit(model) : undefined;
  const samplingAssets = supportsImageReference ? projectAssets : projectAssets.filter((asset) => asset.role === "PRODUCT_TRUTH");
  const generationInputs = isSeedream55Model(model.id)
    ? selectGenerationAssets(samplingAssets, item, { maxImages: inputLimit ?? 0, seed: generationKey })
    : supportsImageReference ? selectGenerationAssets(projectAssets, item) : [];
  const galleryModel = dressFormShot ? null : repository.resolveModelByReferenceHashes(generationInputs.filter((asset) => asset.role === "STYLE_REFERENCE").map((asset) => asset.hash));
  if (item.mode === "PIXEL_PROTECTED") assertPixelProtectedInputs(generationInputs);
  if (dressFormShot) {
    if (!generationInputs.some((asset) => asset.role === "PRODUCT_TRUTH")) throw new Error("MISSING_REQUIRED_ASSET: 人台镜头至少需要绑定一张仍可用的商品原图");
    if (generationInputs.length > (inputLimit ?? model.maxInputImages ?? 0)) throw new Error(`CAPABILITY_UNSUPPORTED: 该人台镜头需要输入 ${generationInputs.length} 张已绑定图片，请调整素材或选择支持该输入数量的模型`);
  }
  const revision = typeof job.input.revision === "string" ? job.input.revision.trim() : "";
  const isRetry = revision === "retry";
  const generationBatchId = typeof job.input.generationBatchId === "string" ? job.input.generationBatchId : job.id;
  const resolution = resolutionFromSnapshot(typeof job.input.imageResolution === "string" ? job.input.imageResolution : item.imageResolution);
  const aspectRatio = (typeof job.input.imageAspectRatio === "string" ? job.input.imageAspectRatio : item.imageAspectRatio) as ImageAspectRatio;
  const defaultAspectRatio = dressFormShot ? DRESS_FORM_ASPECT_RATIO : suiteShot?.shot.aspectRatio as ImageAspectRatio | undefined;
  const effectiveAspectRatio = aspectRatio === "AUTO" ? defaultAspectRatio ?? aspectRatio : aspectRatio;
  const quality = qualityFromSnapshot(job.input.quality);
  const outputFormat = outputFormatFromSnapshot(job.input.outputFormat);
  const size = resolveOpenAiImageSize(model.id, resolution, effectiveAspectRatio, fallbackDefaultSize);
  // 快照只记录实际下发值：参数进入请求体前先按模型能力门控，请求与溯源引用同一份结果。
  const openAiQuality = supportsOpenAiImageQuality(model.id) ? quality ?? "high" : undefined;
  const openAiOutputFormat = supportsOpenAiImageOutputFormat(model.id) ? outputFormat : undefined;
  const basePrompt = (colorMatchProp ? updateDressFormColorMatchPrompt(item.promptInstruction) : item.promptInstruction).trim();
  if (!basePrompt) throw new Error("Storyboard item has no final image prompt; re-plan the storyboard before generating");
  if (/upstream template|template fields|anti-ai guidance|category guidance|promptcontract/i.test(basePrompt)) {
    throw new Error("This storyboard contains an old internal template prompt; re-plan the storyboard before generating");
  }
  const prompt = revision && !isRetry
    ? await reviseGenerationPrompt(project, basePrompt, revision)
    : basePrompt;
  const shotPrompt = dressFormShot ? `${dressFormGenerationDirection(dressFormShot, project.promptLanguage, colorMatchProp)}\n\n${prompt}` : prompt;
  const compiledPrompt = withGenerationAssetRoles(shotPrompt, generationInputs, assignImageHandles(projectAssets), isSeedream55Model(model.id));
  const existingOutput = repository.getOutputByGenerationKey(generationKey);
  if (existingOutput) {
    repository.updateStoryboardItem(item.id, { status: "GENERATED" });
    await updateJob(job, { providerTaskId: null });
    await events.publish(project.id, "output.created", { output: existingOutput });
    return;
  }
  repository.updateStoryboardItem(item.id, { status: "GENERATING", compiledPrompt }); await updateJob(job, { progress: 30 });
  const images = await Promise.all(generationInputs.map(async (asset) => ({ data: await storage.read(asset.storagePath), filename: asset.originalName, mimeType: asset.mimeType })));
  const generator = imageGeneratorFor(provider, model);
  await updateJob(job, { providerTaskId: EXTERNAL_REQUEST_STARTED });
  const inputFidelity = model.imageApiKind === "openai_images" && generationInputs.some((asset) => asset.role === "PRODUCT_TRUTH")
    ? highInputFidelityForOpenAiImageModel(model.id)
    : undefined;
  const result = await generator.generate(model.imageApiKind === "gemini"
    ? { model: model.id, prompt: compiledPrompt, imageAspectRatio: effectiveAspectRatio, imageResolution: resolution, images: images.length ? images : undefined, idempotencyKey: generationKey, signal }
    : { model: model.id, prompt: compiledPrompt, ...openAiImageRequestParams(model.id, resolution, effectiveAspectRatio, fallbackDefaultSize, { quality: openAiQuality, outputFormat: openAiOutputFormat }), images: images.length ? images : undefined, inputFidelity, idempotencyKey: generationKey, signal });
  throwIfCancelled(job);
  await updateJob(job, { progress: 80, providerTaskId: result.providerTaskId ?? EXTERNAL_REQUEST_STARTED });
  // 渠道没兑现 output_format 时本地转码兜底，保证落盘格式与用户选择一致。
  const normalized = await normalizeOutputFormat(result.image, openAiOutputFormat, result.mimeType);
  const stored = await storage.putOutput(project.id, normalized.image, extensionForMime(normalized.mimeType), generationKey);
  throwIfCancelled(job);
  const { width, height } = await outputDerivatives(storage, stored.hash, normalized.image);
  const output = repository.createOutput({
    projectId: project.id,
    storyboardItemId: item.id,
    jobId: job.id,
    candidateIndex,
    generationSnapshot: { providerId, modelId, resolution, aspectRatio: effectiveAspectRatio, size, candidateIndex, ecommerceSkillRecipeIds: item.ecommerceSkillRecipeIds ?? [],
      ...(dressFormShot ? { compiledPrompt } : {}),
      inputAssets: generationInputs.map(({ id, originalName, role, hash }) => ({ id, name: originalName, role, hash })),
      galleryShot: { title: colorMatchProp ? updateDressFormColorMatchTitle(item.displayName) : item.displayName, assetType: item.assetType, shotRole: item.shotRole }, galleryModel,
      ...(colorMatchProp ? { dressFormColorMatchProp: colorMatchProp.id } : {}),
      ...(openAiQuality ? { quality: openAiQuality } : {}), ...(openAiOutputFormat ? { outputFormat: openAiOutputFormat } : {}), ...(revision ? { revision } : {}) },
    storagePath: stored.path,
    hash: stored.hash,
    width,
    height,
    generationKey,
    generationBatchId,
  });
  await updateJob(job, { providerTaskId: null });
  repository.updateStoryboardItem(item.id, { status: "GENERATED" }); await events.publish(project.id, "output.created", { output });
}
