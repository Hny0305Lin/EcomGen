import { randomUUID } from "node:crypto";
import { requestFingerprint, type JobRecord } from "@ecomgen/core";
import { enqueue } from "@ecomgen/jobs";
import { DRESS_FORM_RECIPE_VERSION, DRESS_FORM_ASPECT_RATIO, DRESS_FORM_RECIPE_ID, dressFormShotFromAssetType, fixedShotFromAssetType, imageModelInputLimit, isStyleReference, userAssetKindForRole } from "@ecomgen/contracts";
import type { CreatePlanningJobInput } from "@ecomgen/contracts";
import { planStoryboard } from "@ecomgen/agent";
import { buildReasoningModel } from "@ecomgen/providers";
import { getEcommerceSkillRecipes, IMAGE_INFERENCE_RECIPE_ID, minimumAssetsForRecipes, isSceneRecipe } from "@ecomgen/ecom-skill";
import { packPlanningImages } from "./planning-images.js";
import { assignImageHandles, imageHandle, selectVisionAssets, visionAttachmentMetadata } from "./visual-assets.js";
import type { WorkerContext } from "./context.js";

export async function executePlan(ctx: WorkerContext, job: JobRecord): Promise<void> {
  const { repository, suiteCatalog, secrets, events, executionQueue, updateJob, throwIfCancelled, projectFor, providerFor, visionImageContents, compiledUserTemplates, configuredWebResearch } = ctx;
  throwIfCancelled(job);
  if (job.input.autoGenerate === true) {
    const existing = repository.listJobs(job.projectId!).filter((child) => child.type === "GENERATE" && child.input.autoPlanJobId === job.id);
    if (existing.length) {
      for (const child of existing.filter((entry) => entry.status === "QUEUED")) await enqueue(executionQueue, { jobId: child.id, kind: "generate" });
      await events.publish(job.projectId!, "storyboard.updated", { storyboard: repository.getStoryboard(job.projectId!), items: repository.listStoryboardItems(job.projectId!) });
      return;
    }
  }
  // 计划阶段重新扫描套图目录与用户套图，保证刚导入的竞图套图立即对规划可见。
  await suiteCatalog.refresh();
  const project = projectFor(job); const provider = providerFor(project.reasoningProviderId); const model = provider.models.find((candidate) => candidate.id === project.reasoningModelId);
  if (!model) throw new Error("Configured reasoning model no longer exists in its provider");
  await updateJob(job, { progress: 25 });
  const input = job.input as CreatePlanningJobInput;
  const assets = repository.listAssets(project.id).filter((asset) => asset.purpose !== "SKU");
  let visualAssets = selectVisionAssets(assets);
  if (input.autoInferenceCount && (visualAssets.length !== assets.filter((asset) => asset.mimeType.startsWith("image/")).length ||
    visualAssets.filter(isStyleReference).length !== (input.referenceStyleCount ?? 0))) {
    throw new Error("MISSING_REQUIRED_ASSET: 项目图片数量或参考图已变更，请核对素材后重新规划");
  }
  let dressFormMaxInputImages: number | undefined;
  let sceneMaxInputImages: number | undefined;
  const recipeIds = input.ecommerceSkillRecipeIds ?? [];
  const ecommerceRecipes = getEcommerceSkillRecipes(input.autoInferenceCount ? [...recipeIds, IMAGE_INFERENCE_RECIPE_ID] : recipeIds, "PLAN");
  if (ecommerceRecipes.length > 0) {
    const requiredAssets = minimumAssetsForRecipes(ecommerceRecipes);
    const requiredImageCount = requiredAssets.reduce((total, requirement) => total + requirement.minimum, 0);
    if (!model.supportsVision || !model.supportsTools || !model.supportsStructuredOutput || (model.maxInputImages ?? 0) < requiredImageCount) {
      throw new Error(`CAPABILITY_UNSUPPORTED: 所选推理模型需支持图像输入（至少 ${requiredImageCount} 张）、工具调用和结构化输出`);
    }
    const imageProvider = project.imageProviderId ? providerFor(project.imageProviderId) : undefined;
    const imageModel = imageProvider?.models.find((candidate) => candidate.id === project.imageModelId);
    if (!imageModel || (imageModel.imageApiKind !== "openai_images" && imageModel.imageApiKind !== "gemini") || (imageModelInputLimit(imageModel) ?? 0) < requiredImageCount) {
      throw new Error(`CAPABILITY_UNSUPPORTED: 所选生图模型需支持本次配方要求的 ${requiredImageCount} 张输入图和可执行的图像 API`);
    }
    if (ecommerceRecipes.some((recipe) => recipe.id === DRESS_FORM_RECIPE_ID)) dressFormMaxInputImages = imageModelInputLimit(imageModel);
    if (input.autoInferenceCount || ecommerceRecipes.some((recipe) => isSceneRecipe(recipe.id))) sceneMaxInputImages = imageModelInputLimit(imageModel);
    if (input.referenceStyleCount && (sceneMaxInputImages ?? 0) < 2) throw new Error("CAPABILITY_UNSUPPORTED: 参考图风格分镜需要同时输入产品图和参考图");
    const selected = new Set<string>();
    for (const requirement of requiredAssets) {
      const matches = requirement.role === "PRODUCT_TRUTH"
        ? visualAssets.filter((asset) => asset.role === "PRODUCT_TRUTH")
        : visualAssets.filter((asset) => asset.role === "STYLE_REFERENCE" || asset.role === "LAYOUT_REFERENCE");
      if (matches.length < requirement.minimum) throw new Error(`MISSING_REQUIRED_ASSET: 电商视觉配方所需素材已不可用（${requirement.role}）`);
      for (const asset of matches.slice(0, requirement.minimum)) selected.add(asset.id);
    }
    if (!input.autoInferenceCount) {
      visualAssets = [...visualAssets.filter((asset) => selected.has(asset.id)), ...visualAssets.filter((asset) => !selected.has(asset.id))]
        .slice(0, model.maxInputImages);
    }
  }
  const referenceImages = model.supportsVision ? await visionImageContents(visualAssets) : undefined;
  if (input.imageResolution || input.imageAspectRatio || input.candidatesPerType) {
    repository.updateProject(project.id, {
      imageResolution: input.imageResolution ?? project.imageResolution,
      imageAspectRatio: input.imageAspectRatio ?? project.imageAspectRatio,
      candidatesPerType: input.candidatesPerType ?? project.candidatesPerType
    });
  }
  // 模型上下文只出现 P1/R1 短指代；真实素材 ID 不进入任何提示词，映射在代码内完成。
  const imageHandles = assignImageHandles(assets);
  const visionAttachments = visionAttachmentMetadata(visualAssets.map((asset) => ({ ...asset, name: asset.originalName })), imageHandles);
  const vision = input.autoInferenceCount && referenceImages
    ? await packPlanningImages(referenceImages, visionAttachments, model.maxInputImages ?? 0)
    : { referenceImages, visionAttachments };
  const plannerAssets = visualAssets.map((asset) => ({ id: asset.id, handle: imageHandle(imageHandles, asset.id), role: asset.role, kind: userAssetKindForRole(asset.role), name: asset.originalName, mimeType: asset.mimeType }));
  const webResearch = project.webResearchEnabled ? configuredWebResearch() : undefined;
  repository.createWebResearchAudit(job.id, webResearch ? "AVAILABLE" : project.webResearchEnabled ? "UNAVAILABLE" : "DISABLED");
  const plan = await planStoryboard({
    model: buildReasoningModel({ providerId: provider.id, modelId: model.id, baseUrl: provider.baseUrl, protocol: provider.reasoningProtocol, supportsVision: model.supportsVision, supportsThinking: model.supportsThinking, supportsStructuredOutput: model.supportsStructuredOutput }),
    apiKey: secrets.decrypt(provider.encryptedApiKey),
    projectName: project.name,
    productCategory: project.category,
    productDescription: project.productDescription,
    verifiedFacts: project.verifiedFacts,
    prohibitedClaims: project.prohibitedClaims,
    brandGuidelines: project.brandGuidelines,
    platformTargets: project.platformTargets,
    targetMarket: project.targetMarket,
    copyLanguage: project.copyLanguage,
    promptLanguage: project.promptLanguage,
    defaultMode: project.defaultMode,
    assets: plannerAssets,
    ...vision,
    autoInferenceCount: input.autoInferenceCount,
    referenceStyleCount: input.referenceStyleCount,
    sceneMaxInputImages,
    planningMode: input.planningMode ?? "AI",
    requestedTypes: input.requestedTypes,
    requestedSuiteShots: input.requestedSuiteShots,
    requestedFixedShotIds: input.requestedFixedShotIds,
    ecommerceSkillRecipeIds: input.ecommerceSkillRecipeIds,
    dressFormAdultProps: input.dressFormAdultProps,
    dressFormMaxInputImages,
    suites: suiteCatalog.listSuites(),
    userTemplates: compiledUserTemplates(),
    userInstruction: input.userInstruction,
    candidatesPerType: input.candidatesPerType ?? project.candidatesPerType,
    targetImageCount: input.targetImageCount,
    webResearch: webResearch ? {
      ...webResearch,
      audit: {
        onSearchStarted: () => repository.recordWebResearchSearch(job.id),
        onSourceAttempt: (attempt) => repository.recordWebResearchAttempt({ jobId: job.id, ...attempt })
      }
    } : undefined
  });
  throwIfCancelled(job);
  const effectiveAspectRatio = input.imageAspectRatio ?? project.imageAspectRatio;
  const autoGenerate = job.input.autoGenerate === true;
  const persisted = repository.writeTransaction(() => {
  const storyboard = repository.saveStoryboard(project.id, plan.campaignStyleLock, autoGenerate ? "CONFIRMED" : "DRAFT", plan.items.map((item) => {
    const shotAspectRatio = dressFormShotFromAssetType(item.assetType) ? DRESS_FORM_ASPECT_RATIO : fixedShotFromAssetType(item.assetType)?.ratio;
    return {
      ...item,
      ...(shotAspectRatio ? { imageAspectRatio: effectiveAspectRatio === "AUTO" ? shotAspectRatio : effectiveAspectRatio } : {}),
      ecommerceSkillRecipeIds: item.ecommerceSkillRecipeIds ?? [],
      status: autoGenerate ? "CONFIRMED" : "DRAFT",
      compiledPrompt: null,
    };
  }));
  repository.createPlanningConfigSnapshot({
    projectId: project.id,
    sourceJobId: job.id,
    payload: {
      project: {
        name: project.name, category: project.category, productDescription: project.productDescription,
        verifiedFacts: project.verifiedFacts, prohibitedClaims: project.prohibitedClaims, brandGuidelines: project.brandGuidelines,
        platformTargets: project.platformTargets, targetMarket: project.targetMarket, copyLanguage: project.copyLanguage,
        promptLanguage: project.promptLanguage,
        reasoningProviderId: project.reasoningProviderId, reasoningModelId: project.reasoningModelId,
        imageProviderId: project.imageProviderId, imageModelId: project.imageModelId, defaultMode: project.defaultMode,
        imageResolution: input.imageResolution ?? project.imageResolution, imageAspectRatio: input.imageAspectRatio ?? project.imageAspectRatio,
        candidatesPerType: input.candidatesPerType ?? project.candidatesPerType, webResearchEnabled: project.webResearchEnabled,
      },
      planning: {
        planningMode: input.planningMode ?? "AI", requestedTypes: input.requestedTypes ?? [], requestedSuiteShots: input.requestedSuiteShots ?? [], requestedFixedShotIds: input.requestedFixedShotIds ?? [], ecommerceSkillRecipeIds: input.ecommerceSkillRecipeIds ?? [],
        targetImageCount: input.targetImageCount ?? null, userInstruction: input.userInstruction ?? null,
        ...(input.autoInferenceCount ? { autoInferenceCount: input.autoInferenceCount } : {}),
        ...(input.referenceStyleCount ? { referenceStyleCount: input.referenceStyleCount } : {}),
        ...(input.dressFormAdultProps ? { dressFormAdultProps: true } : {}),
      },
    },
  });
  const items = repository.listStoryboardItems(project.id).filter((item) => item.storyboardVersion === storyboard.version);
  const children = autoGenerate ? items.flatMap((item) => Array.from({ length: item.candidateCount }, (_, index) => {
    const generationBatchId = job.id;
    const generationInput = { generationBatchId, candidateIndex: index + 1, imageResolution: input.imageResolution ?? project.imageResolution, imageAspectRatio: item.imageAspectRatio, autoPlanJobId: job.id,
      ...(dressFormShotFromAssetType(item.assetType) ? { dressFormRecipeVersion: DRESS_FORM_RECIPE_VERSION } : {}) };
    const { autoPlanJobId: _autoPlanJobId, generationBatchId: _generationBatchId, ...fingerprintInput } = generationInput;
    return repository.createJob({ id: randomUUID(), projectId: project.id, storyboardItemId: item.id, type: "GENERATE", input: generationInput,
      requestFingerprint: requestFingerprint({ type: "GENERATE", projectId: project.id, itemId: item.id, storyboardVersion: storyboard.version, itemUpdatedAt: item.updatedAt, providerId: item.imageProviderId, modelId: item.imageModelId, input: fingerprintInput }),
      providerId: item.imageProviderId, modelId: item.imageModelId, estimatedCost: { status: "UNKNOWN", unit: "provider-defined" } });
  })) : [];
  return { storyboard, items, children };
  });
  if (autoGenerate) {
    for (const child of persisted.children) await enqueue(executionQueue, { jobId: child.id, kind: "generate" });
  }
  await updateJob(job, { progress: 90 });
  await events.publish(project.id, "storyboard.updated", { storyboard: persisted.storyboard, items: persisted.items });
}
