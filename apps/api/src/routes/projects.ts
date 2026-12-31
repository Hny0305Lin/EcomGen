import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { EcomRepository, LibraryItemRecord } from "@ecomgen/core";
import { AssetCapacityError, requestFingerprint } from "@ecomgen/core";
import { compileUserTemplate, getEcommerceSkillRecipes, IMAGE_INFERENCE_RECIPE_ID, IMAGE_INFERENCE_RECIPE_VERSION, REFERENCE_STYLE_RECIPE_ID, minimumAssetsForRecipes, minimumRecipeShots, resolveTemplatesWithUser } from "@ecomgen/ecom-skill";
import {
  CopyLibraryAssetToProjectInput,
  UpdateLibraryAssetsInput,
  CreateCopywritingJobInput,
  CreatePlanningJobInput,
  CreateProjectInput,
  UpdateProjectInput,
  UpdateAssetInput,
  DEFAULT_CANDIDATES_PER_TYPE,
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_IMAGE_RESOLUTION,
  DEFAULT_TARGET_IMAGE_COUNT,
  DRESS_FORM_RECIPE_ID,
  DRESS_FORM_RECIPE_VERSION,
  imageModelInputLimit,
  isStyleReference, planningShotLimit, MAX_PRODUCT_IMAGE_ASSETS, MAX_PROJECT_IMAGE_ASSETS,
  MIN_DRESS_FORM_EXTENDED_LIMIT,
  IMAGE_ASPECT_RATIOS,
  IMAGE_RESOLUTIONS,
  MODEL_AGES,
  MODEL_BUILDS,
  MODEL_GENDERS,
  MODEL_HERITAGES,
  MODEL_STATURES,
  PLATFORM_TARGETS,
  TARGET_MARKETS,
  FIXED_STORYBOARD_SHOTS,
  MIN_DRESS_FORM_SHOTS,
} from "@ecomgen/contracts";
import type {
  CopywritingTarget,
  ImageAspectRatio,
  ImageResolution,
  LibraryItemKind,
  PlanningMode,
  PlatformTarget,
  PromptLanguage,
  StoryboardMode,
  TargetMarket,
} from "@ecomgen/contracts";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import {
  UUID_PATTERN,
  assertProjectAssetCapacity,
  saveProjectAsset,
  findProjectAssetByHash,
  candidatesPerType,
  contentHash,
  ensureProject,
  imageDimensions,
  missing,
  parseAssetRole,
  planningImageCount,
  readSegmentationModel,
  verifyCopywritingModel,
  verifyModel,
  writeThumbnail,
} from "../helpers.js";
import { prepareReferenceSeries, resolveSeriesAssets } from "../reference-series.js";
import { parseBody } from "../http-input.js";
import {
  enumArray,
  enumValue,
  objectOfStrings,
  parameter,
  readBoolean,
  readOptionalText,
  readOptionalTextArray,
  readText,
  readTextArray,
} from "../input-normalizers.js";
import { applyModelFields } from "../projectPatch.js";
import { resolveRequestedSuiteShots } from "./suites.js";

function projectDetail(repository: EcomRepository, id: string): object { const project = repository.getProject(id); if (!project) missing("project", id); return { ...project, assets: repository.listAssets(id), storyboard: repository.getStoryboard(id), items: repository.listStoryboardItems(id), outputs: repository.listOutputs(id), jobs: repository.listJobs(id) }; }

/** 规划校验与 Worker 共用同一编译口径；表极小，按请求读取即可保证最新。 */
function compiledUserTemplates(repository: EcomRepository): ReturnType<typeof compileUserTemplate>[] { return repository.listUserTemplates().map((record) => compileUserTemplate({ id: record.id, name: record.name, prompt: record.prompt, defaultSize: record.defaultSize, supportsImageReference: record.supportsImageReference })); }

function platformTargetsValue(value: unknown): PlatformTarget[] {
  const targets = value === undefined || value === null ? [] : enumArray<PlatformTarget>(value, PLATFORM_TARGETS, "platformTargets");
  if (targets.length > 1) throw new ApiError(400, "VALIDATION_ERROR", "platformTargets must contain at most one target");
  return targets;
}

function targetMarketValue(value: unknown): TargetMarket | null {
  if (value === undefined || value === null || value === "") return null;
  return enumValue<TargetMarket>(value, TARGET_MARKETS, "targetMarket");
}

function copyLanguageValue(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const language = readText(value, "copyLanguage");
  if (language.length > 64) throw new ApiError(400, "VALIDATION_ERROR", "copyLanguage must contain 1 to 64 characters");
  return language;
}

function promptLanguageValue(value: unknown): PromptLanguage {
  return enumValue<PromptLanguage>(value, ["CHINESE", "ENGLISH"], "promptLanguage");
}

/** 可选日期时间查询参数：解析失败返回 400，不把非法值静默当成「不限时间」；统一规范化为 UTC ISO 以便与 created_at 字典序比较。 */
function dateTimeParameter(value: unknown, path: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim() : "";
  const parsed = text ? Date.parse(text) : Number.NaN;
  if (Number.isNaN(parsed)) throw new ApiError(400, "VALIDATION_ERROR", `${path} must be an ISO 8601 date-time`);
  return new Date(parsed).toISOString();
}

/** 可选身份维度查询参数：取值必须落在对应契约元组内；空串表示该维度不筛选。 */
function modelSpecParameter<T extends string>(value: unknown, allowed: readonly T[], path: string): T | null {
  return value === undefined || value === null || value === "" ? null : enumValue<T>(value, allowed, path);
}

function publicLibraryAsset(item: LibraryItemRecord): Record<string, unknown> {
  const idBody = item.id.slice(item.id.indexOf(":") + 1);
  // 分层条目 ID 为 layer:<layerExportId>:<index>，下载走分层文件端点；规格包同理按文件下标寻址。
  const url = item.id.startsWith("layer:")
    ? `/api/v1/files/layer-exports/${idBody.slice(0, idBody.lastIndexOf(":"))}/layers/${idBody.slice(idBody.lastIndexOf(":") + 1)}`
    : item.id.startsWith("model:")
      ? `/api/v1/files/model-portraits/${idBody}`
      : item.id.startsWith("pattern:")
        ? `/api/v1/files/patterns/${idBody}`
        : item.id.startsWith("pack:")
          ? `/api/v1/files/print-packs/${idBody.slice(0, idBody.lastIndexOf(":"))}/files/${idBody.slice(idBody.lastIndexOf(":") + 1)}`
          : item.source === "UPLOADED"
            ? `/api/v1/files/assets/${idBody}`
            : `/api/v1/files/outputs/${idBody}`;
  return {
    id: item.id,
    source: item.source,
    kind: item.kind,
    name: item.name,
    projectId: item.projectId,
    projectName: item.projectName,
    mimeType: item.mimeType,
    hash: item.hash,
    width: item.width,
    height: item.height,
    url,
    thumbnailUrl: `/api/v1/files/thumbnails/${item.hash}`,
    createdAt: item.createdAt,
    role: item.role
  };
}

export function registerProjectRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { repository, storage, suiteCatalog, enqueueOrMarkFailed } = ctx;
  app.get("/api/v1/projects", async (request) => {
    const query = typeof request.query === "object" && request.query ? request.query as Record<string, unknown> : {};
    const archivedValue = query.archived;
    const archived = archivedValue === undefined
      ? false
      : archivedValue === true || archivedValue === "true"
        ? true
        : archivedValue === false || archivedValue === "false"
          ? false
          : readBoolean(archivedValue, "archived");
    const projects = repository.listProjects(archived);
    const covers = repository.listProjectCovers(projects.map((project) => project.id));
    return {
      items: projects.map((project) => ({ ...project, cover: covers.get(project.id) ?? { productAssetId: null, coverOutputId: null, previewOutputIds: [], outputCount: 0 } })),
      nextCursor: null
    };
  });
  app.post("/api/v1/projects", async (request, reply) => {
    const body = parseBody(CreateProjectInput, request.body); const platformTargets = platformTargetsValue(body.platformTargets);
    const reasoningProviderId = readText(body.reasoningProviderId, "reasoningProviderId"); const imageProviderId = readText(body.imageProviderId, "imageProviderId");
    verifyModel(repository, reasoningProviderId, readText(body.reasoningModelId, "reasoningModelId"), "reasoning"); verifyModel(repository, imageProviderId, readText(body.imageModelId, "imageModelId"), "image");
    return reply.code(201).send(repository.createProject({
      name: readText(body.name, "name"),
      category: readOptionalText(body.category) ?? null,
      productDescription: readOptionalText(body.productDescription) ?? null,
      verifiedFacts: readOptionalTextArray(body.verifiedFacts) ?? [],
      prohibitedClaims: readOptionalTextArray(body.prohibitedClaims) ?? [],
      brandGuidelines: body.brandGuidelines === undefined ? {} : objectOfStrings(body.brandGuidelines, "brandGuidelines"),
      platformTargets,
      targetMarket: targetMarketValue(body.targetMarket),
      copyLanguage: copyLanguageValue(body.copyLanguage),
      promptLanguage: body.promptLanguage === undefined ? "CHINESE" : promptLanguageValue(body.promptLanguage),
      reasoningProviderId,
      reasoningModelId: readText(body.reasoningModelId, "reasoningModelId"),
      imageProviderId,
      imageModelId: readText(body.imageModelId, "imageModelId"),
      defaultMode: enumValue<StoryboardMode>(body.defaultMode, ["CREATIVE", "PIXEL_PROTECTED"], "defaultMode"),
      imageResolution: body.imageResolution === undefined ? DEFAULT_IMAGE_RESOLUTION : enumValue<ImageResolution>(body.imageResolution, IMAGE_RESOLUTIONS, "imageResolution"),
      imageAspectRatio: body.imageAspectRatio === undefined ? DEFAULT_IMAGE_ASPECT_RATIO : enumValue<ImageAspectRatio>(body.imageAspectRatio, IMAGE_ASPECT_RATIOS, "imageAspectRatio"),
      candidatesPerType: body.candidatesPerType === undefined ? DEFAULT_CANDIDATES_PER_TYPE : candidatesPerType(body.candidatesPerType),
      webResearchEnabled: body.webResearchEnabled === undefined ? false : readBoolean(body.webResearchEnabled, "webResearchEnabled"),
      segmentationModel: body.segmentationModel === undefined || body.segmentationModel === null ? null : readSegmentationModel(repository, body.segmentationModel)
    }));
  });
  app.get("/api/v1/projects/:projectId", async (request) => projectDetail(repository, parameter(request, "projectId")));
  app.patch("/api/v1/projects/:projectId", async (request) => {
    const id = parameter(request, "projectId"); const body = parseBody(UpdateProjectInput, request.body); const current = repository.getProject(id); if (!current) missing("project", id);
    const update: Record<string, unknown> = {};
    if (body.name !== undefined) update.name = readText(body.name, "name");
    if (body.category !== undefined) update.category = readOptionalText(body.category) ?? null;
    if (body.productDescription !== undefined) update.productDescription = readOptionalText(body.productDescription) ?? null;
    if (body.verifiedFacts !== undefined) update.verifiedFacts = readTextArray(body.verifiedFacts, "verifiedFacts");
    if (body.prohibitedClaims !== undefined) update.prohibitedClaims = readTextArray(body.prohibitedClaims, "prohibitedClaims");
    if (body.brandGuidelines !== undefined) update.brandGuidelines = objectOfStrings(body.brandGuidelines, "brandGuidelines");
    if (body.platformTargets !== undefined) update.platformTargets = platformTargetsValue(body.platformTargets);
    if (body.targetMarket !== undefined) update.targetMarket = targetMarketValue(body.targetMarket);
    if (body.copyLanguage !== undefined) update.copyLanguage = copyLanguageValue(body.copyLanguage);
    if (body.promptLanguage !== undefined) update.promptLanguage = promptLanguageValue(body.promptLanguage);
    if (body.defaultMode !== undefined) update.defaultMode = enumValue<StoryboardMode>(body.defaultMode, ["CREATIVE", "PIXEL_PROTECTED"], "defaultMode");
    if (body.imageResolution !== undefined) update.imageResolution = enumValue<ImageResolution>(body.imageResolution, IMAGE_RESOLUTIONS, "imageResolution");
    if (body.imageAspectRatio !== undefined) update.imageAspectRatio = enumValue<ImageAspectRatio>(body.imageAspectRatio, IMAGE_ASPECT_RATIOS, "imageAspectRatio");
    if (body.candidatesPerType !== undefined) update.candidatesPerType = candidatesPerType(body.candidatesPerType);
    if (body.webResearchEnabled !== undefined) update.webResearchEnabled = readBoolean(body.webResearchEnabled, "webResearchEnabled");
    if (body.archived !== undefined) update.archivedAt = readBoolean(body.archived, "archived") ? new Date().toISOString() : null;
    if (body.segmentationModel !== undefined) update.segmentationModel = body.segmentationModel === null ? null : readSegmentationModel(repository, body.segmentationModel);
    applyModelFields(body, update, (providerId, modelId, kind) => verifyModel(repository, providerId, modelId, kind));
    return repository.updateProject(id, update) as object;
  });
  app.delete("/api/v1/projects/:projectId", async (request, reply) => {
    const id = parameter(request, "projectId");
    // 项目 ID 同时是存储目录名：这里只接受 UUID，杜绝 `../` 等穿越参数进入存储层删除越界目录
    if (!UUID_PATTERN.test(id)) throw new ApiError(400, "VALIDATION_ERROR", "projectId must be a UUID");
    const project = repository.getProject(id);
    if (!project) {
      // DELETE 保持幂等，并补清上一次数据库已删除但文件清理失败留下的目录。
      await storage.deleteProject(id);
      return reply.code(204).send();
    }
    if (!project.archivedAt) throw new ApiError(409, "CONFLICT", "Only archived projects can be deleted");
    // 先清文件再删数据库：文件清理失败时保留项目记录，前端可准确重试。
    await storage.deleteProject(id);
    const result = repository.deleteArchivedProject(id);
    if (result === "missing") return reply.code(204).send();
    if (result === "not_archived") throw new ApiError(409, "CONFLICT", "Only archived projects can be deleted");
    return reply.code(204).send();
  });
  app.post("/api/v1/projects/:projectId/assets", async (request) => {
    const projectId = parameter(request, "projectId"); ensureProject(repository, projectId); const data = await request.file(); if (!data) throw new ApiError(400, "VALIDATION_ERROR", "A file is required");
    if (!data.mimetype.startsWith("image/")) throw new ApiError(400, "VALIDATION_ERROR", "Only image files are supported");
    const fields = data.fields as Record<string, { value?: unknown }>;
    const purpose = fields.purpose?.value === "SKU";
    const role = parseAssetRole(fields.kind?.value ?? fields.role?.value);
    const content = await data.toBuffer(); const hash = contentHash(content);
    const existing = repository.listAssets(projectId).find((asset) =>
      asset.hash === hash && (purpose ? asset.purpose === "SKU" : asset.purpose !== "SKU"),
    );
    if (existing) return existing;
    if (!purpose) assertProjectAssetCapacity(repository, projectId, role);
    const stored = await storage.putAsset(projectId, data.filename, content);
    const dimensions = await imageDimensions(content);
    await writeThumbnail(storage, hash, content);
    return saveProjectAsset(repository, storage, { projectId, role, purpose: purpose ? "SKU" : undefined, storagePath: stored.path, hash: stored.hash, originalName: data.filename, mimeType: data.mimetype, width: dimensions.width, height: dimensions.height });
  });
  app.patch("/api/v1/assets/:assetId", async (request) => {
    const id = parameter(request, "assetId");
    const current = repository.getAsset(id);
    if (!current) missing("asset", id);
    const body = parseBody(UpdateAssetInput, request.body);
    if (body.role === undefined && body.kind === undefined) throw new ApiError(400, "VALIDATION_ERROR", "role 或 kind 至少提供一个");
    const role = body.role ?? (body.kind ? parseAssetRole(body.kind) : current.role);
    try {
      return repository.updateAssetRole(id, role)!;
    } catch (error) {
      if (error instanceof AssetCapacityError) throw new ApiError(400, "VALIDATION_ERROR", error.message);
      throw error;
    }
  });
  // 先删文件再删行：行删了就找不到 storagePath；不级联分镜/输出/任务（契约 deleteAsset）
  app.delete("/api/v1/assets/:assetId", async (request, reply) => { const id = parameter(request, "assetId"); const asset = repository.getAsset(id); if (!asset) missing("asset", id); await storage.delete(asset.storagePath); repository.deleteAsset(id); return reply.code(204).send(); });
  // 选择器按内容去重，管理页和查重弹窗需要各个来源独立的 ID。
  app.get("/api/v1/library-assets", async (request) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const kind = typeof query.kind === "string" && query.kind ? enumValue<LibraryItemKind>(query.kind, ["PRODUCT", "REFERENCE", "GENERATED", "LAYER", "MODEL", "PATTERN", "PRINT_PACK"], "kind") : null;
    const q = typeof query.q === "string" && query.q.trim() ? query.q.trim() : null;
    // 项目 ID 与路径参数同口径只接受 UUID：非法值返回 400，不静默当作没传。
    const projectId = typeof query.projectId === "string" && query.projectId.trim() ? query.projectId.trim() : null;
    if (projectId && !UUID_PATTERN.test(projectId)) throw new ApiError(400, "VALIDATION_ERROR", "projectId must be a UUID");
    const createdFrom = dateTimeParameter(query.createdFrom, "createdFrom");
    const createdTo = dateTimeParameter(query.createdTo, "createdTo");
    // 身份维度逐维收紧：任一维度非法即 400，不做「忽略该维度」的降级。
    const modelSpec = {
      gender: modelSpecParameter(query.modelGender, MODEL_GENDERS, "modelGender"),
      age: modelSpecParameter(query.modelAge, MODEL_AGES, "modelAge"),
      heritage: modelSpecParameter(query.modelHeritage, MODEL_HERITAGES, "modelHeritage"),
      stature: modelSpecParameter(query.modelStature, MODEL_STATURES, "modelStature"),
      build: modelSpecParameter(query.modelBuild, MODEL_BUILDS, "modelBuild"),
    };
    const cursor = typeof query.cursor === "string" && query.cursor ? query.cursor : null;
    const limit = typeof query.limit === "string" && query.limit ? Math.min(Math.max(Number.parseInt(query.limit, 10) || 40, 1), 100) : 40;
    const includeDuplicates = query.includeDuplicates !== undefined && enumValue(query.includeDuplicates, ["true", "false"], "includeDuplicates") === "true";
    const page = repository.listLibraryItems({ kind, q, projectId, createdFrom, createdTo, modelSpec, cursor, limit, includeDuplicates });
    return { items: page.items.map(publicLibraryAsset), nextCursor: page.nextCursor, total: page.total };
  });
  app.patch("/api/v1/library-assets", async (request, reply) => {
    const body = parseBody(UpdateLibraryAssetsInput, request.body);
    if (!repository.updateLibraryAssets(body)) throw new ApiError(409, "CONFLICT", "部分图片已变更，请刷新资产库后重试。");
    return reply.code(204).send();
  });
  // 复制而非共享 storage_path：DELETE 资产会删物理文件、deleteProject 按项目目录清理，共享路径会互相破坏
  app.post("/api/v1/projects/:projectId/assets/from-library", async (request, reply) => {
    const projectId = parameter(request, "projectId"); ensureProject(repository, projectId);
    const body = parseBody(CopyLibraryAssetToProjectInput, request.body ?? {});
    const source = repository.resolveLibrarySource(body.itemId); if (!source) missing("library asset", body.itemId);
    const role = parseAssetRole(body.kind ?? body.role ?? source.role ?? "REFERENCE");
    const existing = findProjectAssetByHash(repository, projectId, source.hash);
    if (existing) return reply.code(200).send(existing);
    assertProjectAssetCapacity(repository, projectId, role);
    if (!(await storage.exists(source.storagePath))) throw new ApiError(404, "NOT_FOUND", "Source file is missing");
    const content = await storage.read(source.storagePath);
    const originalName = source.originalName || "library-asset";
    const stored = await storage.putAsset(projectId, originalName, content);
    const asset = await saveProjectAsset(repository, storage, { projectId, role, storagePath: stored.path, hash: stored.hash, originalName, mimeType: source.mimeType, width: null, height: null });
    return reply.code(201).send(asset);
  });
  app.post("/api/v1/projects/:projectId/planning-jobs", async (request, reply) => {
    const projectId = parameter(request, "projectId"); const project = repository.getProject(projectId); if (!project) missing("project", projectId); const body = parseBody(CreatePlanningJobInput, request.body ?? {});
    const ecommerceSkillRecipeIds = readOptionalTextArray(body.ecommerceSkillRecipeIds) ?? [];
    const autoInferenceCount = body.autoInferenceCount;
    if (autoInferenceCount === undefined && body.referenceStyleCount !== undefined) {
      throw new ApiError(400, "VALIDATION_ERROR", "参考图风格分镜数必须包含在自动推理张数中");
    }
    if (ecommerceSkillRecipeIds.includes(IMAGE_INFERENCE_RECIPE_ID) || ecommerceSkillRecipeIds.includes(REFERENCE_STYLE_RECIPE_ID)) {
      throw new ApiError(400, "VALIDATION_ERROR", "请通过 autoInferenceCount 设置自动推理张数");
    }
    if (autoInferenceCount !== undefined) {
      if (body.planningMode === "MANUAL" || body.referenceSeries || body.dressFormAdultProps) {
        throw new ApiError(400, "VALIDATION_ERROR", "看图自动推理仅支持 AI 智能规划，不能与参考套图或人台道具扩展同时使用");
      }
      const total = body.targetImageCount ?? DEFAULT_TARGET_IMAGE_COUNT;
      const minimum = minimumRecipeShots(ecommerceSkillRecipeIds);
      if (autoInferenceCount + minimum > total) {
        throw new ApiError(400, "VALIDATION_ERROR", `共 ${total} 张，所选配方至少需要 ${minimum} 张，请减少自动推理张数或增加规划图片数。`);
      }
    }
    const dressFormSelected = ecommerceSkillRecipeIds.includes(DRESS_FORM_RECIPE_ID);
    if (body.referenceSeries && ecommerceSkillRecipeIds.length > 0) throw new ApiError(400, "VALIDATION_ERROR", "电商视觉配方暂不支持与参考套图规划同时使用");
    if (body.referenceSeries) {
      const instruction = readText(body.userInstruction, "userInstruction");
      const { job, reused } = prepareReferenceSeries(ctx, project, body.referenceSeries, instruction, request.headers["idempotency-key"] ?? null);
      if (!reused) await enqueueOrMarkFailed(job, "plan");
      return reply.code(reused && job.status !== "QUEUED" && job.status !== "RUNNING" ? 200 : 202).send(job);
    }
    const imageAssets = repository.listAssets(projectId).filter((asset) => asset.purpose !== "SKU" && asset.mimeType.startsWith("image/"));
    if (autoInferenceCount && (imageAssets.length > MAX_PROJECT_IMAGE_ASSETS || imageAssets.filter((asset) => asset.role === "PRODUCT_TRUTH").length > MAX_PRODUCT_IMAGE_ASSETS)) {
      throw new ApiError(400, "VALIDATION_ERROR", `请先将产品图减至 ${MAX_PRODUCT_IMAGE_ASSETS} 张以内，产品图和参考图合计不超过 ${MAX_PROJECT_IMAGE_ASSETS} 张。`);
    }
    const referenceCount = imageAssets.filter(isStyleReference).length;
    const referenceStyleCount = autoInferenceCount ? referenceCount : 0;
    if (autoInferenceCount && (autoInferenceCount < referenceStyleCount || (body.referenceStyleCount !== undefined && body.referenceStyleCount !== referenceStyleCount))) {
      throw new ApiError(400, "VALIDATION_ERROR", `当前有 ${referenceCount} 张参考图，每张需要一个推理分镜。请核对素材并调整规划张数。`);
    }
    if (project.defaultMode === "PIXEL_PROTECTED" && !imageAssets.some((asset) => asset.role === "PRODUCT_TRUTH")) {
      throw new ApiError(400, "VALIDATION_ERROR", "PIXEL_PROTECTED planning requires at least one PRODUCT_TRUTH image");
    }
    const requestedTypes = readOptionalTextArray(body.requestedTypes ?? body.imageTypes); if (requestedTypes?.length && resolveTemplatesWithUser(requestedTypes, compiledUserTemplates(repository)).length !== requestedTypes.length) throw new ApiError(400, "VALIDATION_ERROR", "requestedTypes contains an unknown ecom-details-image template ID or alias");
    let ecommerceRecipes;
    try { ecommerceRecipes = getEcommerceSkillRecipes(autoInferenceCount ? [...ecommerceSkillRecipeIds, IMAGE_INFERENCE_RECIPE_ID] : ecommerceSkillRecipeIds, "PLAN"); }
    catch (error) { throw new ApiError(400, "VALIDATION_ERROR", error instanceof Error ? error.message : "Invalid ecommerce recipe selection"); }
    if (body.autoGenerate && !ecommerceRecipes.length) verifyModel(repository, project.imageProviderId, project.imageModelId, "image");
    if (ecommerceRecipes.length > 0) {
      const productCount = imageAssets.filter((asset) => asset.role === "PRODUCT_TRUTH").length;
      const requiredAssets = minimumAssetsForRecipes(ecommerceRecipes);
      const missingRequirements = requiredAssets.filter((requirement) => {
        const count = requirement.role === "PRODUCT_TRUTH" ? productCount : referenceCount;
        return count < requirement.minimum;
      });
      const requiredImageCount = requiredAssets.reduce((total, requirement) => total + requirement.minimum, 0);
      if (missingRequirements.length > 0) {
        const required = requiredAssets.map((asset) => `${asset.role} × ${asset.minimum}`).join("、");
        throw new ApiError(400, "MISSING_REQUIRED_ASSET", `所选电商配方需要 ${required}，当前素材不足`);
      }
      const reasoningProvider = project.reasoningProviderId ? repository.getProvider(project.reasoningProviderId) : undefined;
      const reasoningModel = reasoningProvider?.models.find((model) => model.id === project.reasoningModelId);
      if (!reasoningModel?.supportsVision || !reasoningModel.supportsTools || !reasoningModel.supportsStructuredOutput || (reasoningModel.maxInputImages ?? 0) < requiredImageCount) {
        throw new ApiError(422, "CAPABILITY_UNSUPPORTED", `所选推理模型需声明支持图像输入（至少 ${requiredImageCount} 张）、工具调用和结构化输出才能使用电商视觉配方`);
      }
      verifyModel(repository, project.imageProviderId, project.imageModelId, "image");
      const imageProvider = project.imageProviderId ? repository.getProvider(project.imageProviderId) : undefined;
      const imageModel = imageProvider?.models.find((model) => model.id === project.imageModelId);
      if (referenceStyleCount && (!imageModel || (imageModelInputLimit(imageModel) ?? 0) < 2)) {
        throw new ApiError(422, "CAPABILITY_UNSUPPORTED", "参考图风格分镜需要同时使用产品图和参考图，请选择支持至少 2 张输入图的生图模型。");
      }
      if (!imageModel || (imageModel.imageApiKind !== "openai_images" && imageModel.imageApiKind !== "gemini") || (imageModelInputLimit(imageModel) ?? 0) < requiredImageCount) {
        throw new ApiError(422, "CAPABILITY_UNSUPPORTED", `所选生图模型需声明支持本次配方要求的 ${requiredImageCount} 张输入图和可执行的图像 API`);
      }
    }
    const requestedSuiteShots = resolveRequestedSuiteShots(body.requestedSuiteShots, suiteCatalog);
    const requestedFixedShotIds = readOptionalTextArray(body.requestedFixedShotIds);
    const allowedFixedShotIds = new Set(FIXED_STORYBOARD_SHOTS.map((shot) => shot.id));
    if (requestedFixedShotIds?.some((id) => !allowedFixedShotIds.has(id))) throw new ApiError(400, "VALIDATION_ERROR", "requestedFixedShotIds contains an unknown fixed storyboard shot");
    const planningMode = body.planningMode === undefined ? "AI" : enumValue<PlanningMode>(body.planningMode, ["AI", "MANUAL"], "planningMode");
    if (planningMode === "MANUAL" && !requestedTypes?.length && requestedSuiteShots.length === 0 && !requestedFixedShotIds?.length && !dressFormSelected) throw new ApiError(400, "VALIDATION_ERROR", "MANUAL planning requires templates, suite shots, fixed shots, or the dress form recipe");
    if (planningMode === "MANUAL" && requestedSuiteShots.length > 0 && (requestedTypes?.length || requestedFixedShotIds?.length)) throw new ApiError(400, "VALIDATION_ERROR", "MANUAL suite planning cannot mix suite shots with templates or fixed shots");
    if (planningMode === "MANUAL" && body.targetImageCount !== undefined) throw new ApiError(400, "VALIDATION_ERROR", "targetImageCount is only supported for AI planning");
    if (planningMode === "AI" && requestedSuiteShots.length > 0) throw new ApiError(400, "VALIDATION_ERROR", "requestedSuiteShots is only supported for MANUAL planning");
    if (planningMode === "AI" && requestedFixedShotIds?.length) throw new ApiError(400, "VALIDATION_ERROR", "requestedFixedShotIds is only supported for MANUAL planning");
    const requestedImageCount = planningMode === "AI"
      ? body.targetImageCount === undefined ? DEFAULT_TARGET_IMAGE_COUNT : planningImageCount(body.targetImageCount, planningShotLimit(referenceStyleCount, minimumRecipeShots(ecommerceSkillRecipeIds)))
      : undefined;
    if (requestedImageCount !== undefined && requestedImageCount < ecommerceSkillRecipeIds.length) {
      throw new ApiError(400, "VALIDATION_ERROR", `已选 ${ecommerceSkillRecipeIds.length} 个配方，请增加规划图片数或减少配方。`);
    }
    const dressFormOnly = dressFormSelected && ecommerceSkillRecipeIds.length === 1;
    const targetImageCount = dressFormOnly && requestedImageCount !== undefined
      ? Math.max(requestedImageCount, MIN_DRESS_FORM_SHOTS)
      : requestedImageCount;
    if (body.dressFormAdultProps && (!dressFormOnly || (targetImageCount ?? 0) < MIN_DRESS_FORM_EXTENDED_LIMIT)) {
      throw new ApiError(400, "VALIDATION_ERROR", "成人道具氛围图需要单选服装人台多视角配方，且规划图片上限至少为 9 张");
    }
    const input = {
      // 规划修订号参与指纹：项目事实变化后旧规划任务不再被复用，避免结果基于过期内容
      planningRevision: project.planningRevision,
      ...(dressFormSelected ? { dressFormRecipeVersion: DRESS_FORM_RECIPE_VERSION } : {}),
      planningMode,
      ...(body.autoGenerate ? { autoGenerate: true } : {}),
      requestedTypes,
      requestedSuiteShots: requestedSuiteShots.length ? requestedSuiteShots : undefined,
      requestedFixedShotIds: requestedFixedShotIds?.length ? requestedFixedShotIds : undefined,
      ecommerceSkillRecipeIds: ecommerceSkillRecipeIds.length ? ecommerceSkillRecipeIds : undefined,
      ...(autoInferenceCount ? { autoInferenceCount } : {}),
      ...(autoInferenceCount && referenceStyleCount ? { referenceStyleCount } : {}),
      ...(body.dressFormAdultProps ? { dressFormAdultProps: true } : {}),
      userInstruction: readOptionalText(body.userInstruction),
      candidatesPerType: body.candidatesPerType === undefined ? undefined : candidatesPerType(body.candidatesPerType),
      targetImageCount,
      imageResolution: body.imageResolution === undefined ? undefined : enumValue<ImageResolution>(body.imageResolution, IMAGE_RESOLUTIONS, "imageResolution"),
      imageAspectRatio: body.imageAspectRatio === undefined ? undefined : enumValue<ImageAspectRatio>(body.imageAspectRatio, IMAGE_ASPECT_RATIOS, "imageAspectRatio"),
      regenerationKey: readOptionalText(body.regenerationKey)
    };
    // 套图编辑不改变项目修订号和分镜 ID，需把所选提示词与风格也纳入去重判断。
    const suitePrompts = requestedSuiteShots.map((id) => {
      const { suite, shot } = suiteCatalog.resolveShot(id)!;
      return { promptTemplate: shot.promptTemplate, styleLock: suite.styleLock };
    });
    const fingerprint = requestFingerprint({
      type: "PLAN", projectId, input, idempotencyKey: request.headers["idempotency-key"] ?? null,
      // 上传、删除或变更图片角色不递增项目修订号，看图推理不能复用旧素材的分镜。
      ...(autoInferenceCount ? { inferenceVersion: IMAGE_INFERENCE_RECIPE_VERSION, images: imageAssets.map(({ id, role, hash }) => ({ id, role, hash })) } : {}),
      ...(suitePrompts.length ? { suitePrompts } : {}),
    });
    const existing = repository.findJobByFingerprint(projectId, fingerprint);
    if (existing) return reply.code(existing.status === "SUCCEEDED" ? 200 : 202).send(existing);
    verifyModel(repository, project.reasoningProviderId, project.reasoningModelId, "reasoning");
    const job = repository.createJob({ id: randomUUID(), projectId, storyboardItemId: null, type: "PLAN", input, requestFingerprint: fingerprint, providerId: project.reasoningProviderId, modelId: project.reasoningModelId, estimatedCost: { status: "UNKNOWN", unit: "provider-defined" } });
    await enqueueOrMarkFailed(job, "plan"); return reply.code(202).send(job);
  });
  app.get("/api/v1/projects/:projectId/planning-config-snapshots", async (request) => {
    const projectId = parameter(request, "projectId"); ensureProject(repository, projectId);
    return repository.listPlanningConfigSnapshots(projectId);
  });
  app.post("/api/v1/projects/:projectId/planning-config-snapshots/:snapshotId/apply", async (request) => {
    const projectId = parameter(request, "projectId"); const snapshotId = parameter(request, "snapshotId");
    ensureProject(repository, projectId); const snapshot = repository.getPlanningConfigSnapshot(snapshotId);
    if (!snapshot || snapshot.projectId !== projectId) missing("planning config snapshot", snapshotId);
    const payload = snapshot.payload;
    const project = payload.project;
    verifyModel(repository, project.reasoningProviderId, project.reasoningModelId, "reasoning");
    verifyModel(repository, project.imageProviderId, project.imageModelId, "image");
    const updated = repository.updateProject(projectId, {
      name: project.name, category: project.category, productDescription: project.productDescription,
      verifiedFacts: project.verifiedFacts, prohibitedClaims: project.prohibitedClaims, brandGuidelines: project.brandGuidelines,
      platformTargets: project.platformTargets, targetMarket: project.targetMarket, copyLanguage: project.copyLanguage,
      // 旧快照 payload 没有 promptLanguage，落到与创建时一致的默认值
      promptLanguage: project.promptLanguage ?? "CHINESE",
      reasoningProviderId: project.reasoningProviderId, reasoningModelId: project.reasoningModelId,
      imageProviderId: project.imageProviderId, imageModelId: project.imageModelId, defaultMode: project.defaultMode,
      imageResolution: project.imageResolution, imageAspectRatio: project.imageAspectRatio,
      candidatesPerType: project.candidatesPerType, webResearchEnabled: project.webResearchEnabled,
    });
    if (!updated) missing("project", projectId);
    return { project: updated, snapshot };
  });
  app.post("/api/v1/projects/:projectId/copywriting-jobs", async (request, reply) => {
    const projectId = parameter(request, "projectId");
    const project = repository.getProject(projectId);
    if (!project) missing("project", projectId);
    const productImages = repository.listAssets(projectId).filter((asset) => asset.role === "PRODUCT_TRUTH" && asset.mimeType.startsWith("image/"));
    if (productImages.length === 0) throw new ApiError(400, "VALIDATION_ERROR", "AI copywriting requires at least one product image");
    verifyCopywritingModel(repository, project.reasoningProviderId, project.reasoningModelId);
    const body = parseBody(CreateCopywritingJobInput, request.body ?? {});
    const target = enumValue<CopywritingTarget>(body.target, ["PRODUCT_DESCRIPTION", "PLANNING_INSTRUCTION", "SKU_BATCH", "SKU_CLASSIFY", "XIAOHONGSHU"], "target");
    if (body.socialSources) {
      if ((target !== "XIAOHONGSHU" && target !== "PLANNING_INSTRUCTION") || body.skuImages) {
        throw new ApiError(400, "VALIDATION_ERROR", "图文素材仅用于小红书文案或分镜帮写");
      }
      resolveSeriesAssets(ctx, project, body.socialSources, true);
    }
    if (target === "SKU_CLASSIFY" && !body.skuImages?.length) {
      throw new ApiError(400, "VALIDATION_ERROR", "商品识别需要为每个 SKU 行提供商品真值图");
    }
    if (body.skuImages?.length) {
      const projectAssets = new Map(repository.listAssets(projectId).map((asset) => [asset.id, asset]));
      const rowIndices = new Set<number>();
      for (const row of body.skuImages) {
        if (rowIndices.has(row.rowIndex)) throw new ApiError(400, "VALIDATION_ERROR", "skuImages 的 rowIndex 不能重复");
        rowIndices.add(row.rowIndex);
        for (const assetId of row.assetIds) {
          const asset = projectAssets.get(assetId);
          if (!asset || !asset.mimeType.startsWith("image/") || asset.role !== "PRODUCT_TRUTH") {
            throw new ApiError(400, "VALIDATION_ERROR", "skuImages 只能包含当前项目的商品真值图");
          }
        }
      }
      if (target === "SKU_CLASSIFY" && (!body.skuRows?.length || rowIndices.size !== body.skuRows.length || body.skuRows.some((_, index) => !rowIndices.has(index)))) {
        throw new ApiError(400, "VALIDATION_ERROR", "商品识别图片必须逐行对应所有 SKU 行");
      }
    }
    const input = {
      target,
      regenerationKey: readText(body.regenerationKey, "regenerationKey"),
      socialSources: body.socialSources,
      userInstruction: body.userInstruction?.trim() || undefined,
      skuCategory: body.skuCategory?.trim() || undefined,
      skuComposition: body.skuComposition?.trim() || undefined,
      skuRows: body.skuRows,
      skuImages: body.skuImages,
    };
    const fingerprint = requestFingerprint({ type: "COPYWRITE", projectId, input, idempotencyKey: request.headers["idempotency-key"] ?? null });
    const existing = repository.findJobByFingerprint(projectId, fingerprint);
    if (existing) return reply.code(existing.status === "SUCCEEDED" ? 200 : 202).send(existing);
    const job = repository.createJob({
      id: randomUUID(), projectId, storyboardItemId: null, type: "COPYWRITE", input, requestFingerprint: fingerprint,
      providerId: project.reasoningProviderId, modelId: project.reasoningModelId, estimatedCost: { status: "UNKNOWN", unit: "provider-defined" },
    });
    await enqueueOrMarkFailed(job, "copywrite");
    return reply.code(202).send(job);
  });
}
