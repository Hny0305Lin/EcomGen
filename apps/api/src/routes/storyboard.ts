import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { JobRecord } from "@ecomgen/core";
import { requestFingerprint } from "@ecomgen/core";
import { getTemplate, isUserTemplateId, updateDressFormColorMatchPrompt } from "@ecomgen/ecom-skill";
import {
  ConfirmStoryboardInput,
  CreateGenerationJobInput,
  DEFAULT_DRESS_FORM_COLOR_MATCH_PROP,
  DRESS_FORM_COLOR_MATCH_VIEW,
  DRESS_FORM_RECIPE_VERSION,
  UpdateStoryboardItemInput,
  IMAGE_ASPECT_RATIOS,
  IMAGE_OUTPUT_FORMATS,
  IMAGE_QUALITIES,
  IMAGE_RESOLUTIONS,
  dressFormColorMatchProp,
  dressFormShotFromAssetType,
  fixedShotFromAssetType,
} from "@ecomgen/contracts";
import type { ImageAspectRatio, ImageOutputFormat, ImageQuality, ImageResolution, StoryboardMode } from "@ecomgen/contracts";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { candidatesPerType, clampCandidates, ensureProject, missing, verifyModel } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { validateSeriesEvidence } from "../reference-series.js";
import { enumValue, parameter, readObject, readOptionalText, readText, readTextArray } from "../input-normalizers.js";

export function registerStoryboardRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { database, repository, enqueueOrMarkFailed } = ctx;
  app.get("/api/v1/projects/:projectId/storyboard", async (request) => {
    const projectId = parameter(request, "projectId"); ensureProject(repository, projectId); return { storyboard: repository.getStoryboard(projectId) ?? null, items: repository.listStoryboardItems(projectId) };
  });
  app.patch("/api/v1/storyboard-items/:itemId", async (request) => {
    const itemId = parameter(request, "itemId"); const current = repository.getStoryboardItem(itemId); if (!current) missing("storyboard item", itemId);
    if (current.assetType === "sku-scene") throw new ApiError(409, "CONFLICT", "请在 SKU 批次中操作此行");
    const body = parseBody(UpdateStoryboardItemInput, request.body);
    if (current.status === "GENERATING") {
      throw new ApiError(409, "CONFLICT", "Generating storyboard items cannot be updated");
    }
    if (current.series) {
      if (repository.listJobs(current.projectId).some((job) => job.storyboardItemId === current.id && (job.status === "QUEUED" || job.status === "RUNNING"))) {
        throw new ApiError(409, "CONFLICT", "请等待此镜的当前任务结束后再修改");
      }
      if (Object.keys(body).some((key) => key !== "promptInstruction" && key !== "seriesAnnotations")) {
        throw new ApiError(400, "VALIDATION_ERROR", "系列图保留提交时的取景、模型和素材分配");
      }
      const project = repository.getProject(current.projectId);
      if (!project) missing("project", current.projectId);
      const series = current.series;
      if (body.seriesAnnotations !== undefined && (!series.sourceId || !series.annotations.length
        || body.seriesAnnotations.length !== series.annotations.length || body.seriesAnnotations.some((entry) => entry.assetId !== series.sourceId))) {
        throw new ApiError(400, "VALIDATION_ERROR", "标注必须来自此镜已授权的商品照片");
      }
      const updated = body.seriesAnnotations === undefined ? series : { ...series, annotations: validateSeriesEvidence(body.seriesAnnotations, project) };
      if (body.promptInstruction !== undefined && /\b[PR]\d+\b|\bimage\s+\d+\b/i.test(body.promptInstruction)) {
        throw new ApiError(400, "VALIDATION_ERROR", "请按素材角色描述取景，素材序号由系统按实际下发顺序生成");
      }
      return repository.updateStoryboardItem(itemId, { series: updated, factClaims: updated.annotations.map((entry) => entry.label).filter((label) => project.verifiedFacts.includes(label)),
        ...(body.promptInstruction === undefined ? {} : { promptInstruction: readText(body.promptInstruction, "promptInstruction"), compiledPrompt: null }) });
    }
    if (body.seriesAnnotations !== undefined) throw new ApiError(400, "VALIDATION_ERROR", "标注仅适用于系列图");
    const dressFormShot = dressFormShotFromAssetType(current.assetType);
    const colorMatch = dressFormShot?.view === DRESS_FORM_COLOR_MATCH_VIEW;
    if (dressFormShot && body.mode === "PIXEL_PROTECTED") throw new ApiError(409, "CONFLICT", "实体人台镜头使用创意模式生成指定角度");
    if (fixedShotFromAssetType(current.assetType) && (body.assetType !== undefined || body.displayName !== undefined)) {
      throw new ApiError(409, "CONFLICT", "固定分镜的类型和名称不可修改");
    }
    if (current.status === "GENERATED" && (body.assetType !== undefined || body.displayName !== undefined || (!colorMatch && body.templateVariant !== undefined) || body.referencedAssets !== undefined || body.mode !== undefined || body.promptInstruction !== undefined)) {
      throw new ApiError(409, "CONFLICT", "Generated storyboard items only allow generation-setting updates");
    }
    const patch: Record<string, unknown> = {};
    if (body.assetType !== undefined) {
      const templateId = readText(body.assetType, "assetType");
      if (templateId !== current.assetType) throw new ApiError(409, "CONFLICT", "Storyboard item image type is immutable");
      // assetType 不可变：这里只放行"仍可解析"的既有值（内置模板或未删除的自定义模板）
      if (!dressFormShot && !getTemplate(templateId) && !(isUserTemplateId(templateId) && repository.getUserTemplate(templateId))) throw new ApiError(400, "VALIDATION_ERROR", "assetType must be an ecom-details-image template ID");
    }
    if (body.displayName !== undefined) patch.displayName = readText(body.displayName, "displayName");
    if (body.templateVariant !== undefined) {
      const variant = readOptionalText(body.templateVariant) ?? null;
      if (colorMatch) {
        const prop = variant ? dressFormColorMatchProp(variant) : DEFAULT_DRESS_FORM_COLOR_MATCH_PROP;
        if (!prop) throw new ApiError(400, "VALIDATION_ERROR", "同色道具搭配可选择十字扣、羽毛棒或口环");
        patch.templateVariant = prop.id;
      } else {
        const template = getTemplate(current.assetType);
        if (variant && !template?.variants[variant]) throw new ApiError(400, "VALIDATION_ERROR", "templateVariant is not declared by the selected ecom-details-image template");
        patch.templateVariant = variant;
      }
    }
    if (body.candidateCount !== undefined) patch.candidateCount = candidatesPerType(body.candidateCount);
    if (body.imageModel !== undefined) {
      const model = readObject(body.imageModel, "imageModel");
      const providerId = readText(model.providerId, "imageModel.providerId");
      const modelId = readText(model.modelId, "imageModel.modelId");
      verifyModel(repository, providerId, modelId, "image");
      patch.imageProviderId = providerId;
      patch.imageModelId = modelId;
    }
    if (body.imageResolution !== undefined) patch.imageResolution = enumValue<ImageResolution>(body.imageResolution, IMAGE_RESOLUTIONS, "imageResolution");
    if (body.imageAspectRatio !== undefined) patch.imageAspectRatio = enumValue<ImageAspectRatio>(body.imageAspectRatio, IMAGE_ASPECT_RATIOS, "imageAspectRatio");
    if (body.referencedAssets !== undefined) {
      const ids = readTextArray(body.referencedAssets, "referencedAssets");
      const assets = new Map(repository.listAssets(current.projectId).map((asset) => [asset.id, asset]));
      if (ids.some((id) => !assets.has(id))) throw new ApiError(400, "VALIDATION_ERROR", "referencedAssets must belong to this project");
      if (dressFormShot && !ids.some((id) => {
        const asset = assets.get(id);
        return asset?.role === "PRODUCT_TRUTH" && asset.mimeType.startsWith("image/");
      })) throw new ApiError(400, "MISSING_REQUIRED_ASSET", "人台镜头至少需要绑定一张商品原图");
      patch.referencedAssets = ids;
    }
    if (body.mode !== undefined) patch.mode = enumValue<StoryboardMode>(body.mode, ["CREATIVE", "PIXEL_PROTECTED"], "mode");
    if (body.promptInstruction !== undefined || (colorMatch && body.templateVariant !== undefined)) {
      const prompt = body.promptInstruction === undefined ? current.promptInstruction : readText(body.promptInstruction, "promptInstruction");
      const nextPrompt = colorMatch ? updateDressFormColorMatchPrompt(prompt) : prompt;
      if (nextPrompt !== current.promptInstruction) patch.promptInstruction = nextPrompt;
    }
    return repository.updateStoryboardItem(itemId, patch) as object;
  });
  app.delete("/api/v1/storyboard-items/:itemId", async (request, reply) => {
    const itemId = parameter(request, "itemId");
    const current = repository.getStoryboardItem(itemId);
    if (!current) missing("storyboard item", itemId);
    if (current.assetType === "sku-scene") throw new ApiError(409, "CONFLICT", "请在 SKU 批次中操作此行");
    if (dressFormShotFromAssetType(current.assetType)?.required) {
      throw new ApiError(409, "CONFLICT", "服装人台多视角必须保留正面、左侧面、右侧面和背面");
    }
    if (current.series || fixedShotFromAssetType(current.assetType) || current.status === "GENERATING" || current.status === "GENERATED") {
      throw new ApiError(409, "CONFLICT", "Generated or generating storyboard items cannot be deleted");
    }
    repository.deleteStoryboardItem(itemId);
    return reply.code(204).send();
  });
  app.post("/api/v1/projects/:projectId/storyboard/confirm", async (request) => {
    const projectId = parameter(request, "projectId");
    const storyboard = repository.getStoryboard(projectId);
    // 确认携带发起编辑时看到的版本：与当前版本不一致即并发冲突，拒绝并带回当前版本，防止旧页面覆盖新页面
    const body = parseBody(ConfirmStoryboardInput, request.body ?? {});
    if (body.generationBatchId) {
      const items = repository.listStoryboardItems(projectId).filter((item) => item.series?.planJobId === body.generationBatchId);
      if (!items.length || items.some((item) => item.storyboardVersion !== body.version)) throw new ApiError(409, "CONFLICT", "系列分镜已变化，请刷新后重试");
      repository.writeTransaction(() => {
        for (const item of items) {
          if (item.status === "DRAFT") repository.updateStoryboardItem(item.id, { status: "CONFIRMED" });
        }
      });
      const first = items[0]!;
      return { projectId, version: body.version, status: "CONFIRMED", campaignStyleLock: "", createdAt: first.createdAt, updatedAt: new Date().toISOString() };
    }
    if (!storyboard) throw new ApiError(409, "CONFLICT", "A draft storyboard must exist before confirmation");
    if (body.version !== storyboard.version) {
      throw new ApiError(409, "CONFLICT", `分镜已被其他修改更新（当前版本 ${storyboard.version}），请刷新后重试`, [{ path: "/version", reason: `expected ${storyboard.version}` }]);
    }
    return repository.confirmStoryboard(projectId) as object;
  });
  app.post("/api/v1/projects/:projectId/generation-jobs", async (request, reply) => {
    const projectId = parameter(request, "projectId"); const storyboard = repository.getStoryboard(projectId);
    const body = parseBody(CreateGenerationJobInput, request.body); const itemIds = readTextArray(body.storyboardItemIds, "storyboardItemIds"); if (itemIds.length === 0) throw new ApiError(400, "VALIDATION_ERROR", "At least one storyboardItemId is required");
    const config = body.generationConfig ?? null;
    const revision = readOptionalText(body.revision);
    const requestedBatchId = readOptionalText(body.generationBatchId);
    const generationBatchId = requestedBatchId ?? (revision === "retry"
      ? repository.listOutputs(projectId).find((output) => itemIds.includes(output.storyboardItemId) && !output.editSessionId)?.generationBatchId ?? randomUUID()
      : randomUUID());
    const overrideResolution = config?.imageResolution === undefined ? undefined : enumValue<ImageResolution>(config.imageResolution, IMAGE_RESOLUTIONS, "generationConfig.imageResolution");
    const overrideAspect = config?.imageAspectRatio === undefined ? undefined : enumValue<ImageAspectRatio>(config.imageAspectRatio, IMAGE_ASPECT_RATIOS, "generationConfig.imageAspectRatio");
    const overrideQuality = config?.quality === undefined ? undefined : enumValue<ImageQuality>(config.quality, IMAGE_QUALITIES, "generationConfig.quality");
    const overrideOutputFormat = config?.outputFormat === undefined ? undefined : enumValue<ImageOutputFormat>(config.outputFormat, IMAGE_OUTPUT_FORMATS, "generationConfig.outputFormat");
    const overrideCandidates = config?.candidateCount === undefined ? undefined : candidatesPerType(config.candidateCount);
    const overrideModel = config?.imageModel;
    const overrideProviderId = overrideModel ? readText(overrideModel.providerId, "generationConfig.imageModel.providerId") : undefined;
    const overrideModelId = overrideModel ? readText(overrideModel.modelId, "generationConfig.imageModel.modelId") : undefined;
    if (overrideProviderId && overrideModelId) verifyModel(repository, overrideProviderId, overrideModelId, "image");
    const project = repository.getProject(projectId); if (!project) missing("project", projectId);
    // 先完整校验全部 item，再在单个事务里创建任务：部分写入后返回 400 会留下不可执行的孤儿任务
    const plans = [...new Set(itemIds)].map((itemId) => {
      const item = repository.getStoryboardItem(itemId); if (!item || item.projectId !== projectId) throw new ApiError(400, "VALIDATION_ERROR", "Storyboard item does not belong to this project");
      if (item.assetType === "sku-scene") throw new ApiError(409, "CONFLICT", "请在 SKU 批次中授权生成");
      if (item.series) {
        if (requestedBatchId !== item.series.planJobId || item.status === "DRAFT" || item.series.blocked) throw new ApiError(409, "CONFLICT", item.series.blocked ?? "请先确认此系列分镜，并使用原系列批次生成");
        if (config || (revision && revision !== "retry")) throw new ApiError(400, "VALIDATION_ERROR", "系列图重做使用此镜已授权的素材和模型");
        const latest = repository.listJobs(projectId).find((job) => job.storyboardItemId === item.id && job.status !== "CANCELLED");
        if (latest?.status === "FAILED" && !latest.retryable) throw new ApiError(409, "CONFLICT", "此镜的 Provider 请求结果未知，请先核对 Provider 账单和结果");
        if (latest && (latest.status === "QUEUED" || latest.status === "RUNNING" || (!revision && latest.status === "SUCCEEDED"))) return { item, candidateCount: 0, existing: latest };
        if (!overrideProviderId && item.series.execution === "GENERATE") verifyModel(repository, item.imageProviderId, item.imageModelId, "image");
        return { item, candidateCount: 1 };
      }
      if (storyboard?.status !== "CONFIRMED") throw new ApiError(409, "CONFLICT", "Confirm the storyboard before generation");
      if (!overrideProviderId || !overrideModelId) verifyModel(repository, item.imageProviderId, item.imageModelId, "image");
      return { item, candidateCount: overrideCandidates ?? clampCandidates(item.candidateCount) };
    });
    const jobs: JobRecord[] = [];
    const created: JobRecord[] = [];
    const writeJobs = database.transaction(() => {
      for (const { item, candidateCount, existing: active } of plans) {
        if (active) { jobs.push(active); continue; }
        // 有效 Provider/模型参与指纹：切换 Provider 或模型必须产生新任务，不能复用旧结果
        const effectiveProviderId = overrideProviderId ?? item.imageProviderId;
        const effectiveModelId = overrideModelId ?? item.imageModelId;
        const dressFormShot = dressFormShotFromAssetType(item.assetType);
        for (let index = 0; index < candidateCount; index++) {
          const input = {
            revision,
            generationBatchId,
            candidateIndex: index + 1,
            imageResolution: overrideResolution ?? item.imageResolution,
            imageAspectRatio: overrideAspect ?? item.imageAspectRatio,
            quality: overrideQuality,
            outputFormat: overrideOutputFormat,
            ...(dressFormShot ? { dressFormRecipeVersion: DRESS_FORM_RECIPE_VERSION } : {}),
            ...(dressFormShot?.view === DRESS_FORM_COLOR_MATCH_VIEW
              ? { dressFormColorMatchProp: dressFormColorMatchProp(item.templateVariant)?.id ?? DEFAULT_DRESS_FORM_COLOR_MATCH_PROP.id }
              : {}),
            ...(item.series ? { series: item.series, finalPrompt: item.promptInstruction } : {}),
          };
          const { generationBatchId: _generationBatchId, ...fingerprintInput } = input;
          const fingerprint = requestFingerprint({ type: "GENERATE", projectId, itemId: item.id, storyboardVersion: item.series ? item.storyboardVersion : storyboard?.version, itemUpdatedAt: item.updatedAt, providerId: effectiveProviderId, modelId: effectiveModelId, input: fingerprintInput, idempotencyKey: request.headers["idempotency-key"] ?? null });
          const existing = repository.findJobByFingerprint(projectId, fingerprint);
          if (existing) { jobs.push(existing); continue; }
          const job = repository.createJob({ id: randomUUID(), projectId, storyboardItemId: item.id, type: "GENERATE", input, requestFingerprint: fingerprint, providerId: effectiveProviderId, modelId: effectiveModelId, estimatedCost: item.series?.execution === "SOURCE" ? { status: "KNOWN", amount: 0, unit: "local" } : { status: "UNKNOWN", unit: "provider-defined" } });
          jobs.push(job); created.push(job);
        }
      }
    });
    writeJobs();
    // 入队失败只回滚本次新建的任务：按指纹复用的既有任务不属于本请求的失败面
    await enqueueOrMarkFailed(jobs, "generate", { markable: created });
    return reply.code(202).send({ jobs });
  });
}
