import { prepareSkuPlan, finishSkuImage, skuRequestSize } from "./sku-imaging.js";
import type { SkuDerivation } from "@ecomgen/core";
import { createHash } from "node:crypto";
import type { JobRecord } from "@ecomgen/core";
import { EXTERNAL_REQUEST_STARTED } from "@ecomgen/core";
import { DEFAULT_DRESS_FORM_COLOR_MATCH_PROP, DRESS_FORM_ASPECT_RATIO, DRESS_FORM_COLOR_MATCH_VIEW, dressFormColorMatchProp, dressFormShotFromAssetType, fixedShotFromAssetType, seriesImageInputLimit, imageModelInputLimit, isStyleReference, isSeedream55Model, resolveOpenAiImageSize, supportsOpenAiImageOutputFormat, supportsOpenAiImageQuality, updateDressFormColorMatchTitle } from "@ecomgen/contracts";
import type { ImageAspectRatio, ImageResolution } from "@ecomgen/contracts";
import { dressFormGenerationDirection, dressFormShotNotes, getTemplate, IMAGE_INFERENCE_RECIPE_ID, REFERENCE_STYLE_RECIPE_ID, isSceneRecipe, updateDressFormColorMatchPrompt } from "@ecomgen/ecom-skill";
import { imageEditCapabilitiesFor, highInputFidelityForOpenAiImageModel } from "@ecomgen/providers";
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
  if (item.assetType !== "sku-scene" && !repository.getStoryboard(project.id)) throw new Error("Storyboard is missing");
  const dressFormShot = dressFormShotFromAssetType(item.assetType);
  const colorMatchProp = dressFormShot?.view === DRESS_FORM_COLOR_MATCH_VIEW
    ? dressFormColorMatchProp(job.input.dressFormColorMatchProp ?? item.templateVariant) ?? DEFAULT_DRESS_FORM_COLOR_MATCH_PROP
    : undefined;
  const fixedShot = fixedShotFromAssetType(item.assetType);
  const skuBatch = typeof job.input.skuBatchId === "string" ? repository.getSkuBatch(job.input.skuBatchId) : undefined;
  const sku = skuBatch?.skus.find((row) => row.id === job.input.skuId);
  const derivation = job.input.skuDerivation as SkuDerivation | undefined;
  const skuScene = item.assetType === "sku-scene";
  if (skuScene || job.input.skuBatchId != null || job.input.skuId != null || derivation) {
    if ((job.input.action === "TEMPLATE" || job.input.action === "LOCAL") && derivation?.source.kind !== job.input.action) throw new Error("SKU 派生任务缺少来源");
    if (!skuScene || !skuBatch || !sku || skuBatch.projectId !== project.id || sku.jobId !== job.id ||
        sku.id !== item.id || sku.storyboardItemId !== item.id || item.mode !== "CREATIVE" ||
        skuBatch.preflight.modelId !== model.id || skuBatch.preflight.providerId !== provider.id ||
        skuBatch.preflight.imageApiKind !== model.imageApiKind || skuBatch.preflight.limit !== seriesImageInputLimit(model) ||
        job.input.generationBatchId !== skuBatch.id || job.input.imageResolution !== skuBatch.imageResolution ||
        job.input.imageAspectRatio !== (item.imageAspectRatio ?? skuBatch.imageAspectRatio) || job.input.candidateIndex !== 1 ||
        (job.input.revision != null && job.input.revision !== "retry")) {
      throw new Error("SKU 行、执行条目或生图模型与授权不匹配，请重新预检");
    }
  }
  const template = dressFormShot || skuScene ? undefined : getTemplate(fixedShot?.template ?? item.assetType) ?? compiledUserTemplates().find((userTemplate) => userTemplate.id === item.assetType);
  const suiteShot = template || dressFormShot || skuScene ? undefined : suiteCatalog.resolveShot(item.assetType);
  if (!template && !suiteShot && !dressFormShot && !skuScene) throw new Error("分镜引用的模板或套图分镜不存在或已被删除（" + item.assetType + "），无法生成；请删除该分镜或重新规划");
  const supportsImageReference = skuScene ? true : template ? template.supports_image_reference : suiteShot?.shot.supportsImageReference !== false;
  const fallbackDefaultSize = template ? template.defaultSize : "1024x1536";
  const projectAssets = repository.listAssets(project.id).filter((asset) => skuScene || asset.purpose !== "SKU");
  const candidateIndex = typeof job.input.candidateIndex === "number" ? job.input.candidateIndex : 1;
  const generationKey = generationKeyFor(job.id, candidateIndex);
  // Seedream 5.5 的四图额度包含商品图；渠道声明更低容量时继续遵守该容量。
  const inputLimit = isSeedream55Model(model.id) ? imageModelInputLimit(model) : undefined;
  const samplingAssets = supportsImageReference ? projectAssets : projectAssets.filter((asset) => asset.role === "PRODUCT_TRUTH");
  // 同批的其他商品绝不能被项目级抽样、截断或自动补图带入当前请求。
  const referencedIds = item.referencedAssets;
  function authorizedAssets() {
    if (!sku || !skuBatch) throw new Error("SKU 授权不存在");
    if(derivation?.source.kind==="LOCAL") return [];
    const ids = [...sku.assetIds, ...(derivation ? [] : skuBatch.sceneReferenceAssetIds)];
    if (!sku.assetIds.length || ids.length !== referencedIds.length || ids.length + (derivation ? 1 : 0) > skuBatch.preflight.limit) {
      throw new Error("SKU 输入数量与授权不匹配或已超出模型上限");
    }
    return ids.map((id, index) => {
      const asset = projectAssets.find((entry) => entry.id === id);
      const saved = skuBatch.preflight.assets.find((entry) => entry.id === id);
      if (id !== referencedIds[index] || !asset || !saved || asset.projectId !== project.id ||
          !asset.mimeType.startsWith("image/") || asset.hash !== saved.hash || asset.role !== saved.role ||
          (index < sku.assetIds.length ? asset.role !== "PRODUCT_TRUTH" : !["STYLE_REFERENCE", "LAYOUT_REFERENCE"].includes(asset.role))) {
        throw new Error("MISSING_REQUIRED_ASSET: SKU 商品或参考图已变化，请核对后重新预检");
      }
      return asset;
    });
  }
  const styleShot = item.ecommerceSkillRecipeIds?.[0] === REFERENCE_STYLE_RECIPE_ID;
  const inferred = styleShot || item.ecommerceSkillRecipeIds?.[0] === IMAGE_INFERENCE_RECIPE_ID;
  // 推理镜头的配色和版式逐张绑定，随机补图或带上其他款式会打乱 P/R 指代。
  const boundAssets = inferred ? samplingAssets.filter((asset) => referencedIds.includes(asset.id)) : projectAssets;
  const generationInputs = skuScene ? authorizedAssets() : !inferred && isSeedream55Model(model.id)
    ? selectGenerationAssets(samplingAssets, item, { maxImages: inputLimit ?? 0, seed: generationKey })
    : supportsImageReference ? selectGenerationAssets(boundAssets, item) : [];
  if (inferred) {
    if (styleShot && (generationInputs.filter(isStyleReference).length !== 1 || generationInputs.filter((asset) => asset.role !== "PRODUCT_TRUTH").length !== 1)) {
      throw new Error("MISSING_REQUIRED_ASSET: 参考图风格分镜需要一张对应的参考图，请核对素材或重新规划");
    }
    if (generationInputs.length !== new Set(referencedIds).size || !generationInputs.some((asset) => asset.role === "PRODUCT_TRUTH")) {
      throw new Error("MISSING_REQUIRED_ASSET: 看图推理需要绑定的产品原图和参考图，请检查素材或重新规划");
    }
    if (generationInputs.length > (imageModelInputLimit(model) ?? 0)) {
      throw new Error("CAPABILITY_UNSUPPORTED: 分镜绑定的图片超过当前生图模型输入上限，请调整素材或重新规划");
    }
  }
  const galleryModel = dressFormShot || skuScene ? null : repository.resolveModelByReferenceHashes(generationInputs.filter((asset) => asset.role === "STYLE_REFERENCE").map((asset) => asset.hash));
  if (item.mode === "PIXEL_PROTECTED") assertPixelProtectedInputs(generationInputs);
  if (isSceneRecipe(item.ecommerceSkillRecipeIds?.[0]) && !generationInputs.some((asset) => asset.role === "PRODUCT_TRUTH")) {
    throw new Error("MISSING_REQUIRED_ASSET: 场景图需要至少一张可用的产品原图，请检查分镜绑定的素材");
  }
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
  const defaultSize = resolveOpenAiImageSize(model.id, resolution, effectiveAspectRatio, fallbackDefaultSize);
  const size = skuScene ? skuRequestSize(model.id, resolution, effectiveAspectRatio, defaultSize) : defaultSize;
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
  // 改稿模型可能改写棚拍要求。将配方布景放在补充说明之后，单镜重做也只下发一次。
  const shotPrompt = dressFormShot
    ? [dressFormShotNotes(prompt), dressFormGenerationDirection(dressFormShot, project.promptLanguage, colorMatchProp)].join("\n\n")
    : prompt;
  // 换色已逐张确认完整提示词，通用商品图角色说明中的保留原色要求会抵消换色指令。
  const recolor = skuBatch?.composition === "RECOLOR" && !derivation;
  const standardPrompt = recolor ? shotPrompt : withGenerationAssetRoles(shotPrompt, generationInputs, skuScene ? undefined : assignImageHandles(projectAssets), !skuScene && isSeedream55Model(model.id));
  const existingOutput = repository.getOutputByGenerationKey(generationKey);
  if (existingOutput) {
    repository.updateStoryboardItem(item.id, { status: "GENERATED" });
    await updateJob(job, { providerTaskId: null });
    await events.publish(project.id, "output.created", { output: existingOutput });
    return;
  }
  repository.updateStoryboardItem(item.id, { status: "GENERATING" });
  await updateJob(job, { progress: 30 });
  const originals = await Promise.all(generationInputs.map(async (asset) => {
    const data = await storage.read(asset.storagePath);
    if (skuScene && createHash("sha256").update(data).digest("hex") !== asset.hash) {
      throw new Error("SKU 素材文件与预检内容不一致，请重新上传");
    }
    return { data, filename: asset.originalName, mimeType: asset.mimeType };
  }));
  throwIfCancelled(job);
  const plan = skuBatch && sku && derivation ? await prepareSkuPlan(ctx,job,skuBatch,sku,derivation,originals,
    model.imageApiKind === "openai_images" && Boolean(imageEditCapabilitiesFor(model)?.supportsMaskEdit),signal) : undefined;
  const images=plan?.images ?? originals;
  const compiledPrompt=(plan?.prompt ?? standardPrompt)+(skuScene && !recolor && effectiveAspectRatio!=="AUTO" ? "\nOutput canvas aspect ratio: "+effectiveAspectRatio+". Preserve product proportions." : "");
  repository.updateStoryboardItem(item.id,{compiledPrompt});
  throwIfCancelled(job);
  const generator = imageGeneratorFor(provider, model);
  await updateJob(job, { providerTaskId: EXTERNAL_REQUEST_STARTED });
  const inputFidelity = model.imageApiKind === "openai_images" && (plan || generationInputs.some((asset) => asset.role === "PRODUCT_TRUTH"))
    ? highInputFidelityForOpenAiImageModel(model.id)
    : undefined;
  const result = await generator.generate(model.imageApiKind === "gemini"
    ? { model: model.id, prompt: compiledPrompt, imageAspectRatio: effectiveAspectRatio, imageResolution: resolution, images: images.length ? images : undefined, idempotencyKey: generationKey, signal }
    : { model: model.id, prompt: compiledPrompt, ...openAiImageRequestParams(model.id, resolution, effectiveAspectRatio, fallbackDefaultSize, { quality: openAiQuality, outputFormat: openAiOutputFormat }), size, ...(plan?.mask?{mask:plan.mask}:{}), images: images.length ? images : undefined, inputFidelity, idempotencyKey: generationKey, ...(skuScene ? { disableTransientRetry: true } : {}), signal });
  throwIfCancelled(job);
  await updateJob(job, { progress: 80, providerTaskId: skuScene ? EXTERNAL_REQUEST_STARTED : result.providerTaskId ?? EXTERNAL_REQUEST_STARTED });
  // 渠道没兑现 output_format 时本地转码兜底，保证落盘格式与用户选择一致。
  const finished=skuScene ? await finishSkuImage(result.image,effectiveAspectRatio,plan) : undefined;
  const normalized = finished ?? await normalizeOutputFormat(result.image, openAiOutputFormat, result.mimeType);
  const stored = await storage.putOutput(project.id, normalized.image, extensionForMime(normalized.mimeType), generationKey);
  throwIfCancelled(job);
  const measured = await outputDerivatives(storage, stored.hash, normalized.image);
  const { width, height } = finished ?? measured;
  const output = repository.createOutput({
    projectId: project.id,
    storyboardItemId: item.id,
    jobId: job.id,
    candidateIndex,
    generationSnapshot: { providerId, modelId, resolution, aspectRatio: effectiveAspectRatio, size, candidateIndex, ecommerceSkillRecipeIds: item.ecommerceSkillRecipeIds ?? [],
      ...(dressFormShot || skuScene ? { compiledPrompt } : {}),
      inputAssets: generationInputs.map(({ id, originalName, role, hash }) => ({ id, name: originalName, role, hash })),
      galleryShot: { title: colorMatchProp ? updateDressFormColorMatchTitle(item.displayName) : item.displayName, assetType: item.assetType, shotRole: item.shotRole }, galleryModel,
      ...(colorMatchProp ? { dressFormColorMatchProp: colorMatchProp.id } : {}),
      ...(finished ? {skuProcessing:finished.processing} : {}),
      ...(derivation ? {skuSource:derivation.source} : {}),
      ...(skuScene && inputFidelity ? { inputFidelity } : {}),
      ...(skuBatch && sku ? { skuBatchId: skuBatch.id, skuId: sku.id, skuCode: sku.skuCode,
        skuName: sku.name, skuVariant: sku.variant, skuScene: { category: skuBatch.category, composition: skuBatch.composition,
          description: derivation ? derivation.source.message ?? "版本模板" : skuBatch.sceneDescription, referenceIds: derivation ? [] : skuBatch.sceneReferenceAssetIds } } : {}),
      ...(openAiQuality ? { quality: openAiQuality } : {}), ...(openAiOutputFormat ? { outputFormat: openAiOutputFormat } : {}), ...(revision ? { revision } : {}) },
    ...(derivation?.source.kind === "LOCAL" && derivation.source.outputId ? {
      parentOutputId: derivation.source.outputId,
      rootOutputId: repository.getOutput(derivation.source.outputId)?.rootOutputId ?? derivation.source.outputId,
    } : {}),
    storagePath: stored.path,
    hash: stored.hash,
    width,
    height,
    generationKey,
    generationBatchId,
  });
  if (!skuScene) await updateJob(job, { providerTaskId: null });
  repository.updateStoryboardItem(item.id, { status: "GENERATED" });
  await events.publish(project.id, "output.created", { output });
}
