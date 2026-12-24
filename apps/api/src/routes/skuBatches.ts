import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  CreateSkuBatchInput,
  ConfirmSkuBatchInput,
  RetrySkuBatchInput,
  resolveSkuCodes,
  seriesImageInputLimit,
  skuSubjectInstruction,
  type SkuBatch,
  type SkuBatchSku,
} from "@ecomgen/contracts";
import { requestFingerprint, type JobRecord } from "@ecomgen/core";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { ensureProject, missing } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { parameter } from "../input-normalizers.js";

function conflict(message: string): never {
  throw new ApiError(409, "CONFLICT", message);
}
function invalid(message: string): never {
  throw new ApiError(400, "VALIDATION_ERROR", message);
}

type RowInput = Pick<SkuBatchSku, "skuCode" | "assetIds">;
function inspect(
  { repository }: ApiContext,
  projectId: string,
  rows: RowInput[],
  references: string[],
): SkuBatch["preflight"] {
  const project = repository.getProject(projectId) ?? missing("project", projectId);
  const { imageProviderId: providerId, imageModelId: modelId } = project;
  const provider = providerId ? repository.getProvider(providerId) : undefined;
  const model = provider?.models.find((candidate) => candidate.id === modelId);
  const assets = new Map(repository.listAssets(projectId).map((asset) => [asset.id, asset]));
  function check(id: string, code?: string) {
    const asset = assets.get(id);
    if (
      !asset ||
      asset.projectId !== projectId ||
      !asset.mimeType.startsWith("image/") ||
      (code ? asset.role !== "PRODUCT_TRUTH" : asset.role !== "STYLE_REFERENCE" && asset.role !== "LAYOUT_REFERENCE")
    ) {
      throw new ApiError(
        400,
        "MISSING_REQUIRED_ASSET",
        code ? code + " 缺少本项目商品真值图，请重新核对" : "场景图只能使用本项目风格或版式参考图",
      );
    }
    return { id, name: asset.originalName, role: asset.role, hash: asset.hash };
  }
  const checked = [
    ...rows.flatMap((row) => row.assetIds.map((id) => check(id, row.skuCode))),
    ...references.map((id) => check(id)),
  ];
  return {
    providerId,
    modelId,
    imageApiKind: model?.imageApiKind ?? null,
    limit: model ? seriesImageInputLimit(model) : 0,
    assets: [...new Map(checked.map((asset) => [asset.id, asset])).values()],
  };
}

function prepare(ctx: ApiContext, projectId: string, body: CreateSkuBatchInput) {
  const project = ctx.repository.getProject(projectId) ?? missing("project", projectId);
  const sceneDescription = body.sceneDescription.trim();
  const references = body.sceneReferenceAssetIds ?? [];
  if (!sceneDescription && !references.length) invalid("请填写共同场景或选择参考图");
  const resolved = resolveSkuCodes(body.skus);
  const codes = new Set<string>();
  const rows = body.skus.map((row, index) => {
    const skuCode = resolved[index]!;
    if (!skuCode || !row.name.trim() || /[\u0000-\u001f]/.test(skuCode) || codes.has(skuCode))
      invalid("请填写商品名称。手填的 SKU 编号不能重复或包含控制字符");
    codes.add(skuCode);
    return { ...row, skuCode, name: row.name.trim(), variant: row.variant?.trim() || null };
  });
  const preview = body.previewSkuCode?.trim();
  if (preview !== undefined && !codes.has(preview)) invalid("请选择本批次中的样图 SKU");
  const preflight = inspect(ctx, projectId, rows, references);
  const warnings: string[] = [];
  const skus = rows.map((row) => {
    const count = row.assetIds.length + references.length;
    const error = !preflight.limit
      ? "请选择支持图片输入的生图模型"
      : count > preflight.limit
        ? "需要 " + count + " 张输入，模型上限为 " + preflight.limit + " 张。请减少素材或更换模型"
        : null;
    if (error) warnings.push(row.skuCode + " · " + error);
    return { ...row, storyboardItemId: null, status: error ? ("BLOCKED" as const) : ("READY" as const), error };
  });
  const batch = ctx.repository.createSkuBatch({
    id: randomUUID(),
    projectId,
    category: body.category,
    composition: body.composition ?? "PRESERVE_COMPOSITION",
    status: warnings.length ? "DRAFT" : "PRECHECKED",
    sceneDescription,
    sceneReferenceAssetIds: references,
    previewSkuId: null,
    previewConfirmed: false,
    imageResolution: body.imageResolution ?? project.imageResolution,
    imageAspectRatio: body.imageAspectRatio ?? project.imageAspectRatio,
    preflight,
    skus,
    estimatedCost: { status: "UNKNOWN", unit: "provider-defined", imageCount: skus.length },
  });
  if (preview) {
    batch.previewSkuId = batch.skus.find((sku) => sku.skuCode === preview)!.id;
    ctx.repository.updateSkuBatch(batch.id, { previewSkuId: batch.previewSkuId });
  }
  return { batch, warnings };
}

function prompt(batch: SkuBatch, sku: SkuBatchSku): string {
  const preserve = batch.composition === "PRESERVE_COMPOSITION";
  return [
    "Produce one commercial product photograph. Use authorized materials only. Show adults only, never minors, no nudity.",
    "SKU code: " +
      sku.skuCode +
      ". Product: " +
      sku.name +
      ". Variant: " +
      (sku.variant ?? "unspecified") +
      ". These are identifiers, never overlay them as text.",
    "Use only the attached PRODUCT TRUTH images for product identity. Keep the exact color and visible construction. Do not import any product, logo, text, social account, comment, review or marketing claim from scene references. Reference roles are limited to the indicated environment, props, lighting, style or layout.",
    batch.category === "PHONE"
      ? "Preserve the phone or accessory silhouette, camera and lens layout, screen, buttons, ports, markings, attachment points and included parts. Keep strap routing, weave, knots and clasps exactly as shown. Do not depict invisible specifications."
      : batch.category === "APPAREL"
        ? "Preserve garment color, print, silhouette, neckline, sleeves, straps, lace, fasteners, seams and hem. Do not infer fabric properties, unseen structure or fit claims. Only adults, fully clothed, non-sexual commercial presentation. Never use minors." +
          (preserve ? " Keep the original display method and drape." : " Use flat lay unless a dress form or an adult model is requested.")
        : "Preserve the product's exact visible color, silhouette, markings, construction and included parts. Do not infer invisible specifications or add unsupported details.",
    "Shared scene: " + (batch.sceneDescription || "Use the supplied scene references."),
    preserve
      ? skuSubjectInstruction(sku.name) + "\n" +
        "Preserve the first product image's subject exactly as it appears in Image 1, including pose, position, scale, orientation, framing, colors, materials, texture, markings and every visible part. Do not redraw, retouch, recolor, relight, crop, cover, add or remove any product detail. Other product views only clarify details. Edit only the surroundings. Match the background lighting and contact shadows to the original subject. Ignore any conflicting scene, style or layout instruction."
      : "Use the same framing, camera angle, product scale and placement specified by the shared scene across variants. Repose only where supported by the product evidence. Do not redesign, recolor or substitute the product.",
  ].join("\n");
}

function submit(ctx: ApiContext, batch: SkuBatch, rows: SkuBatchSku[], action: ConfirmSkuBatchInput["action"] | "RETRY") {
  const { repository } = ctx;
  const current = inspect(ctx, batch.projectId, rows, batch.sceneReferenceAssetIds);
  const expected = batch.preflight;
  if (
    !current.limit ||
    current.limit !== expected.limit ||
    current.imageApiKind !== expected.imageApiKind ||
    current.modelId !== expected.modelId ||
    current.providerId !== expected.providerId ||
    current.assets.some(
      (asset) =>
        !expected.assets.some((saved) => saved.id === asset.id && saved.hash === asset.hash && saved.role === asset.role),
    )
  ) {
    conflict("模型或素材已变化，请复制批次并重新预检");
  }
  if (action !== "RETRY") {
    repository.saveStoryboard(
      batch.projectId,
      batch.sceneDescription,
      "CONFIRMED",
      rows.map((sku, sortOrder) => ({
        assetType: "sku-scene",
        displayName: sku.skuCode + " · " + sku.name,
        shotRole: "SCENE",
        templateVariant: batch.composition,
        candidateCount: 1,
        referencedAssets: [...sku.assetIds, ...batch.sceneReferenceAssetIds],
        mode: "CREATIVE",
        status: "CONFIRMED",
        promptInstruction: prompt(batch, sku),
        compiledPrompt: null,
        factClaims: [],
        riskFlags: [],
        sortOrder,
        imageProviderId: current.providerId,
        imageModelId: current.modelId,
        imageResolution: batch.imageResolution,
        imageAspectRatio: batch.imageAspectRatio,
      })),
      rows.map((sku) => sku.id),
    );
  }
  const jobs = rows.map((sku) => {
    const input = {
      generationBatchId: batch.id,
      skuBatchId: batch.id,
      skuId: sku.id,
      action,
      authorizedCount: rows.length,
      ...(action === "RETRY" ? { revision: "retry", previousJobId: sku.jobId } : {}),
      ...(action === "REMAINING" ? { previewJobId: batch.skus.find((row) => row.id === batch.previewSkuId)?.jobId } : {}),
      candidateIndex: 1,
      imageResolution: batch.imageResolution,
      imageAspectRatio: batch.imageAspectRatio,
    };
    const job = repository.createJob({
      id: randomUUID(),
      projectId: batch.projectId,
      storyboardItemId: sku.id,
      type: "GENERATE",
      input,
      requestFingerprint: requestFingerprint({ type: "SKU_BATCH_GENERATE", input }),
      providerId: current.providerId,
      modelId: current.modelId,
      estimatedCost: { status: "UNKNOWN", unit: "provider-defined", imageCount: 1 },
    });
    repository.bindSkuJob(sku.id, sku.id, job.id);
    return job;
  });
  if (action === "REMAINING") repository.updateSkuBatch(batch.id, { previewConfirmed: true });
  return { jobs, created: true };
}

function confirm(ctx: ApiContext, batch: SkuBatch, body: ConfirmSkuBatchInput) {
  if (batch.status === "DRAFT") conflict("预检未通过，请修正后重新预检");
  const preview = batch.skus.find((sku) => sku.id === batch.previewSkuId);
  if (body.action === "DIRECT" ? !!preview : !preview) conflict("请按预检时选择的方式授权");
  if (body.action === "REMAINING" && (!preview || preview.status !== "SUCCEEDED" || preview.jobId !== body.previewJobId)) {
    conflict("请先查看并确认本次成功的样图");
  }
  const rows =
    body.action === "DIRECT"
      ? batch.skus
      : body.action === "PREVIEW"
        ? [preview!]
        : batch.skus.filter((row) => row.id !== batch.previewSkuId);
  if (body.imageCount !== rows.length) conflict("授权张数与预检不符");
  if (rows.every((row) => row.jobId)) {
    const previous = ctx.repository.listJobsByIds(rows.map((row) => row.jobId!));
    if (previous.size !== rows.length) conflict("原任务缺失，禁止重复提交");
    return { created: false, jobs: rows.map((row) => previous.get(row.jobId!)!) };
  }
  if (!rows.every((row) => row.status === "READY" && !row.jobId)) conflict("请按行重做已提交的商品");
  return submit(ctx, batch, rows, body.action);
}

function retry(
  ctx: ApiContext,
  batch: SkuBatch,
  skuId: string,
  body: RetrySkuBatchInput,
): { jobs: JobRecord[]; created: boolean } {
  const sku = batch.skus.find((row) => row.id === skuId);
  if (!sku?.jobId || sku.storyboardItemId !== skuId) conflict("请先提交该 SKU");
  const latest = ctx.repository.getJob(sku.jobId);
  if (latest?.input.previousJobId === body.previousJobId) return { jobs: [latest], created: false };
  if (!latest || latest.id !== body.previousJobId || !["SUCCEEDED", "FAILED", "CANCELLED"].includes(latest.status))
    conflict("该行正在执行或已有新版本，请刷新");
  if (latest.status !== "SUCCEEDED" && !latest.retryable) conflict("外部请求结果不确定，请先核对账单和结果，不能重复扣费");
  return submit(ctx, batch, [sku], "RETRY");
}

/** 授权与行、任务绑定在同一写事务中完成，提交事务后才允许入队。 */
export function registerSkuBatchRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const { repository, enqueueOrMarkFailed } = ctx;
  const read = (id: string) => repository.getSkuBatch(id) ?? missing("sku batch", id);
  app.get("/api/v1/projects/:projectId/sku-batches", async (request) => {
    const projectId = parameter(request, "projectId");
    ensureProject(repository, projectId);
    return { items: repository.listSkuBatches(projectId) };
  });
  app.get("/api/v1/sku-batches/:batchId", async (request) => read(parameter(request, "batchId")));
  app.post("/api/v1/projects/:projectId/sku-batches", async (request, reply) => {
    const body = parseBody(CreateSkuBatchInput, request.body);
    return reply.code(201).send(repository.writeTransaction(() => prepare(ctx, parameter(request, "projectId"), body)));
  });
  app.post("/api/v1/sku-batches/:batchId/confirm", async (request, reply) => {
    const id = parameter(request, "batchId");
    const body = parseBody(ConfirmSkuBatchInput, request.body);
    const { jobs, created } = repository.writeTransaction(() => confirm(ctx, read(id), body));
    if (created) await enqueueOrMarkFailed(jobs, "generate");
    return reply.code(202).send({ batch: read(id), jobs });
  });
  app.post("/api/v1/sku-batches/:batchId/skus/:skuId/retry", async (request, reply) => {
    const id = parameter(request, "batchId");
    const body = parseBody(RetrySkuBatchInput, request.body);
    const { jobs, created } = repository.writeTransaction(() => retry(ctx, read(id), parameter(request, "skuId"), body));
    if (created) await enqueueOrMarkFailed(jobs, "generate");
    return reply.code(202).send({ batch: read(id), job: jobs[0] });
  });
}
