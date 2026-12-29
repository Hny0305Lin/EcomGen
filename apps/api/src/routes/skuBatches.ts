import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  CreateSkuBatchInput,
  SkuEditFields,
  ConfirmSkuBatchInput,
  RetrySkuBatchInput,
  resolveSkuCodes,
  seriesImageInputLimit,
  skuSubjectInstruction,
  type SkuBatch,
  type SkuBatchSku,
} from "@ecomgen/contracts";
import { requestFingerprint, type JobRecord, type SkuDerivation } from "@ecomgen/core";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { ensureProject, missing, readSegmentationModel } from "../helpers.js";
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
  if (body.imageAspectRatio && body.imageAspectRatio !== project.imageAspectRatio)
    conflict("左侧比例已变化，请刷新后重新预检");
  const sceneDescription = body.sceneDescription.trim();
  const references = body.sceneReferenceAssetIds ?? [];
  const recolor = body.composition === "RECOLOR";
  const originalColor = body.originalColor?.trim();
  if (recolor) {
    if (!originalColor || body.localOnly || body.previewSkuCode || references.length || sceneDescription)
      invalid("请填写商品原色，换色批次仅使用原图并逐色生成");
  } else if (body.originalColor !== undefined) invalid("仅换色批次可设置商品原色");
  if (body.localOnly && (body.previewSkuCode || references.length || sceneDescription))
    invalid("局部编辑批次请直接选择商品原图");
  if (!recolor && !body.localOnly && !sceneDescription && !references.length) invalid("请填写共同场景或选择参考图");
  const resolved = resolveSkuCodes(body.skus);
  const codes = new Set<string>();
  const rows = body.skus.map((row, index) => {
    const skuCode = resolved[index]!;
    if (!skuCode || !row.name.trim() || /[\u0000-\u001f]/.test(skuCode) || codes.has(skuCode))
      invalid("请填写商品名称。手填的 SKU 编号不能重复或包含控制字符");
    codes.add(skuCode);
    return { ...row, skuCode, name: row.name.trim(), variant: row.variant?.trim() || null };
  });
  if (recolor) {
    const first = rows[0]!;
    const colors = new Set<string>();
    for (const row of rows) {
      if (row.name !== first.name || row.assetIds.join() !== first.assetIds.join())
        invalid("每种颜色必须使用同一商品和相同顺序的原图");
      const color = row.variant?.normalize("NFKC").toLowerCase();
      if (!color || colors.has(color)) invalid("请选择不同的目标颜色，每色生成一张");
      colors.add(color);
    }
  }
  const preview = body.previewSkuCode?.trim();
  if (preview !== undefined && !codes.has(preview)) invalid("请选择本批次中的样图 SKU");
  const preflight = inspect(ctx, projectId, rows, references);
  if (originalColor) preflight.originalColor = originalColor;
  const warnings: string[] = [];
  const skus = rows.map((row) => {
    const count = body.localOnly ? 1 : row.assetIds.length + references.length;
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
    imageAspectRatio: project.imageAspectRatio,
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
          (preserve
            ? " Keep the original display method and drape."
            : " Use flat lay unless a dress form or an adult model is requested.")
          : batch.category === "COMPUTER"
            ? "Preserve the exact computer or office product silhouette, ports, keyboard layout, screen proportions, buttons, cables, connectors, labels and included parts. Do not invent hardware specifications or performance claims."
            : batch.category === "PET"
              ? "Preserve the exact pet-supply product shape, visible dimensions, materials, closures, seams, attachments, textures and included parts. Do not add animals, functions or safety claims unless supported by product images and user facts."
        : "Preserve the product's exact visible color, silhouette, markings, construction and included parts. Do not infer invisible specifications or add unsupported details.",
    "Shared scene: " + (batch.sceneDescription || "Use the supplied scene references."),
    preserve
      ? skuSubjectInstruction(sku.name) +
        "\n" +
        "Preserve the first product image's subject exactly as it appears in Image 1, including pose, position, scale, orientation, framing, colors, materials, texture, markings and every visible part. Do not redraw, retouch, recolor, relight, crop, cover, add or remove any product detail. Other product views only clarify details. Edit only the surroundings. Match the background lighting and contact shadows to the original subject. Ignore any conflicting scene, style or layout instruction."
      : "Use the same framing, camera angle, product scale and placement specified by the shared scene across variants. Repose only where supported by the product evidence. Do not redesign, recolor or substitute the product.",
  ].join("\n");
}

function authorizedRatio(ctx: ApiContext, batch: SkuBatch, expected?: SkuBatch["imageAspectRatio"]) {
  const project = ctx.repository.getProject(batch.projectId) ?? missing("project", batch.projectId);
  if (expected && expected !== project.imageAspectRatio) conflict("左侧比例已变化，请刷新后重新确认");
  return project.imageAspectRatio;
}

function sourceOutput(ctx: ApiContext, batch: SkuBatch, id: string) {
  const output = ctx.repository.getOutput(id);
  const row = batch.skus.find((s) => s.id === output?.generationSnapshot?.skuId);
  if (
    !output ||
    !row ||
    output.projectId !== batch.projectId ||
    output.storyboardItemId !== row.id ||
    output.generationSnapshot?.skuBatchId !== batch.id
  )
    conflict("请选择本批次的有效成品版本");
  return { outputId: id, hash: output.hash, skuId: row.id, skuCode: row.skuCode };
}

function segmentation(ctx: ApiContext, batch: SkuBatch, modelId?: string) {
  if (!modelId) return;
  const ref = ctx.repository.getProject(batch.projectId)?.segmentationModel;
  if (!ref || ref.modelId !== modelId || !["fal", "gitee_sam3", "grounded_sam"].includes(ref.protocol))
    conflict("请先选择可用的单主体分割模型，或手动涂抹选区");
  return readSegmentationModel(ctx.repository, ref);
}

function submit(
  ctx: ApiContext,
  batch: SkuBatch,
  rows: SkuBatchSku[],
  action: ConfirmSkuBatchInput["action"] | "RETRY" | "LOCAL",
  expectedRatio?: SkuBatch["imageAspectRatio"],
  derivation?: SkuDerivation,
  colorPrompts?: Map<string, string>,
) {
  const { repository } = ctx;
  const { source } = derivation ?? {};
  const imageAspectRatio = authorizedRatio(ctx, batch, expectedRatio);
  const local = source?.kind === "LOCAL";
  if (batch.status === "DRAFT" || !rows.length) conflict("请先完成预检");
  if (source && action !== "RETRY") {
    // 事务内检查整次授权，包括已失败或已被新版本替换的旧任务，网络重发不会重复扣费。
    const previous = repository
      .listJobs(batch.projectId)
      .filter((job) => job.input.skuBatchId === batch.id && job.input.runId === source.runId);
    if (previous.length) {
      if (
        previous.length !== rows.length ||
        rows.some(
          (row) =>
            !previous.some(
              (job) =>
                job.storyboardItemId === row.id &&
                job.input.action === action &&
                requestFingerprint(job.input.skuDerivation as SkuDerivation) === requestFingerprint(derivation!),
            ),
        )
      )
        conflict("此授权编号已用于其他操作");
      return { jobs: previous, created: false };
    }
  }
  for (const row of rows) {
    if (row.jobId && row.status !== "SUCCEEDED" && (!row.retryable || !["FAILED", "CANCELLED"].includes(row.status)))
      conflict(row.skuCode + " 正在执行或外部请求结果不确定，请核对后再提交");
    if (source?.kind === "TEMPLATE" && row.assetIds.length + 1 > batch.preflight.limit)
      conflict(row.skuCode + " 商品图加模板超过模型输入上限，请减少素材并重新预检");
  }
  if (source?.outputId && sourceOutput(ctx, batch, source.outputId).hash !== source.hash) conflict("来源版本已变化");
  const refs = source ? [] : batch.sceneReferenceAssetIds;
  const current = inspect(
    ctx,
    batch.projectId,
    local ? (source.assetId ? [{ skuCode: source.skuCode, assetIds: [source.assetId] }] : []) : rows,
    refs,
  );
  const expected = batch.preflight;
  if (
    !current.limit ||
    current.limit !== expected.limit ||
    current.imageApiKind !== expected.imageApiKind ||
    current.modelId !== expected.modelId ||
    current.providerId !== expected.providerId ||
    current.assets.some(
      (asset) =>
        !expected.assets.some(
          (saved) => saved.id === asset.id && saved.hash === asset.hash && saved.role === asset.role,
        ),
    )
  ) {
    conflict("模型或素材已变化，请复制批次并重新预检");
  }
  const references = (sku: SkuBatchSku) =>
    local ? (source.assetId ? [source.assetId] : []) : [...sku.assetIds, ...refs];
  const unbound = rows.filter((row) => !row.storyboardItemId);
  if (unbound.length) {
    repository.saveStoryboard(
      batch.projectId,
      batch.sceneDescription,
      "CONFIRMED",
      unbound.map((sku, sortOrder) => ({
        assetType: "sku-scene",
        displayName: batch.composition === "RECOLOR" ? sku.name + " · " + sku.variant : sku.skuCode + " · " + sku.name,
        shotRole: "SCENE",
        templateVariant: batch.composition,
        candidateCount: 1,
        referencedAssets: references(sku),
        mode: "CREATIVE",
        status: "CONFIRMED",
        promptInstruction: colorPrompts?.get(sku.id) ?? prompt(batch, sku),
        compiledPrompt: null,
        factClaims: [],
        riskFlags: [],
        sortOrder,
        imageProviderId: current.providerId,
        imageModelId: current.modelId,
        imageResolution: batch.imageResolution,
        imageAspectRatio,
      })),
      unbound.map((sku) => sku.id),
    );
  }
  const jobs = rows.map((sku) => {
    if (sku.storyboardItemId)
      repository.updateStoryboardItem(sku.id, {
        imageAspectRatio,
        referencedAssets: references(sku),
        ...(action === "RETRY" || batch.composition === "RECOLOR" ? {} : { promptInstruction: prompt(batch, sku) }),
        compiledPrompt: null,
      });
    const input = {
      ...(derivation
        ? { skuDerivation: derivation, ...(action !== "RETRY" ? { runId: derivation.source.runId } : {}) }
        : {}),
      generationBatchId: batch.id,
      ...(colorPrompts ? { colorPromptHash: requestFingerprint({ prompt: colorPrompts.get(sku.id) }) } : {}),
      skuBatchId: batch.id,
      skuId: sku.id,
      action,
      authorizedCount: rows.length,
      ...(action === "RETRY" ? { revision: "retry", previousJobId: sku.jobId } : {}),
      ...(action === "REMAINING"
        ? { previewJobId: batch.skus.find((row) => row.id === batch.previewSkuId)?.jobId }
        : {}),
      candidateIndex: 1,
      imageResolution: batch.imageResolution,
      imageAspectRatio,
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
  if (action === "REMAINING" || action === "TEMPLATE") repository.updateSkuBatch(batch.id, { previewConfirmed: true });
  return { jobs, created: true };
}

function confirm(ctx: ApiContext, batch: SkuBatch, body: ConfirmSkuBatchInput) {
  if (batch.status === "DRAFT") conflict("预检未通过，请修正后重新预检");
  const recolor = batch.composition === "RECOLOR";
  let colorPrompts: Map<string, string> | undefined;
  if (recolor) {
    if (body.action !== "DIRECT" || body.colorPrompts?.length !== batch.skus.length)
      invalid("请逐色确认所有换色提示词");
    colorPrompts = new Map(body.colorPrompts.map(({ skuId, prompt }) => [skuId, prompt.trim()]));
    for (const row of batch.skus) {
      if (!colorPrompts.get(row.id)) invalid("每种颜色需要一条对应的非空提示词");
    }
  } else if (body.colorPrompts) invalid("仅换色批次可提交逐色提示词");
  if (body.action === "TEMPLATE") {
    if (!body.templateOutputId || !body.requestId || !body.expectedAspectRatio) invalid("请选择模板版本并确认比例");
    const ref = sourceOutput(ctx, batch, body.templateOutputId);
    const targets = batch.skus.filter((s) => s.id !== ref.skuId);
    if (body.imageCount !== targets.length) conflict("请确认其余所有 SKU 的张数");
    return submit(ctx, batch, targets, "TEMPLATE", body.expectedAspectRatio, {
      source: { ...ref, kind: "TEMPLATE", runId: body.requestId, segmentationModelId: body.segmentationModelId },
      segmentation: segmentation(ctx, batch, body.segmentationModelId),
    });
  }
  if (!recolor && !batch.sceneDescription && !batch.sceneReferenceAssetIds.length) conflict("请从商品图或历史版本开始编辑");
  const preview = batch.skus.find((sku) => sku.id === batch.previewSkuId);
  if (body.action === "DIRECT" ? !!preview : !preview) conflict("请按预检时选择的方式授权");
  if (
    body.action === "REMAINING" &&
    (!preview || preview.status !== "SUCCEEDED" || preview.jobId !== body.previewJobId)
  ) {
    conflict("请先查看并确认本次成功的样图");
  }
  const candidates =
    body.action === "DIRECT"
      ? batch.skus
      : body.action === "PREVIEW"
        ? [preview!]
        : batch.skus.filter((row) => row.id !== batch.previewSkuId);
  // 已经单独编辑过的行不再参加首次整批出图，保留独立授权和历史版本。
  const rows = recolor ? candidates : candidates.filter((row) => !row.source);
  if (body.imageCount !== rows.length) conflict("授权张数与预检不符");
  if (rows.every((row) => row.jobId)) {
    const previous = ctx.repository.listJobsByIds(rows.map((row) => row.jobId!));
    if (previous.size !== rows.length) conflict("原任务缺失，禁止重复提交");
    if (colorPrompts) {
      for (const row of rows) {
        if (previous.get(row.jobId!)?.input.colorPromptHash !== requestFingerprint({ prompt: colorPrompts.get(row.id) }))
          conflict("该换色批次已提交，请刷新查看结果或复制修改后重新预检");
      }
    }
    return { created: false, jobs: rows.map((row) => previous.get(row.jobId!)!) };
  }
  if (!rows.every((row) => row.status === "READY" && !row.jobId)) conflict("请按行重做已提交的商品");
  return submit(ctx, batch, rows, body.action, body.expectedAspectRatio, undefined, colorPrompts);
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
  if (latest.status !== "SUCCEEDED" && !latest.retryable)
    conflict("外部请求结果不确定，请先核对账单和结果，不能重复扣费");
  return submit(
    ctx,
    batch,
    [sku],
    "RETRY",
    body.expectedAspectRatio,
    latest.input.skuDerivation as SkuDerivation | undefined,
  );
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
  app.get("/api/v1/sku-batches", async () => ({ items: repository.listAllSkuBatches() }));
  app.get("/api/v1/sku-batches/:batchId", async (request) => read(parameter(request, "batchId")));
  app.delete("/api/v1/sku-batches/:batchId", async (request, reply) => {
    const result = repository.deleteSkuBatch(parameter(request, "batchId"));
    if (result === "missing") return reply.code(204).send();
    if (result === "running") throw new ApiError(409, "CONFLICT", "批次正在生成，请完成或停止任务后再删除");
    return reply.code(204).send();
  });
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
  app.post("/api/v1/sku-batches/:batchId/skus/:skuId/edit", async (request, reply) => {
    const id = parameter(request, "batchId");
    const skuId = parameter(request, "skuId");
    const { projectId } = read(id);
    const fields = new Map<string, string>();
    const files = new Map<string, Buffer>();
    for await (const part of request.parts()) {
      if (fields.has(part.fieldname) || files.has(part.fieldname)) invalid("重复的局部编辑参数");
      if (part.type === "file") {
        const bytes = await part.toBuffer();
        if (!["editMask", "protectMask"].includes(part.fieldname) || part.mimetype !== "image/png" || !bytes.length)
          invalid("请上传有效的 PNG 选区");
        files.set(part.fieldname, bytes);
      } else fields.set(part.fieldname, String(part.value));
    }
    const body = parseBody(SkuEditFields, Object.fromEntries(fields));
    const message = body.message.trim();
    const part = body.part?.trim();
    if (!message) invalid("请描述修改要求");
    if (!files.has("editMask") && (!part || !body.segmentationModelId))
      invalid("希望修改商品的哪个部分？请涂抹或选择分割模型并描述部位");
    const store = (key: string) =>
      files.has(key)
        ? ctx.storage.putEditArtifact(projectId, id, body.requestId, key + ".png", files.get(key)!)
        : undefined;
    const [mask, protect] = await Promise.all([store("editMask"), store("protectMask")]);
    const { jobs, created } = repository.writeTransaction(() => {
      const batch = read(id);
      const source = batch.skus.find((s) => s.id === body.sourceSkuId);
      const target = batch.skus.find((s) => s.id === skuId);
      if (!source || !target) invalid("请选择本批次商品");
      if (batch.composition === "RECOLOR" && !target.jobId) conflict("请先确认换色提示词并生成，再进行局部编辑");
      const asset = batch.preflight.assets.find((a) => a.id === body.sourceId && source.assetIds.includes(a.id));
      const ref =
        body.sourceKind === "OUTPUT"
          ? sourceOutput(ctx, batch, body.sourceId)
          : asset
            ? { assetId: asset.id, hash: asset.hash, skuId: source.id, skuCode: source.skuCode }
            : undefined;
      if (!ref || ref.skuId !== source.id) conflict("来源图片与 SKU 不符");
      if (target.jobId !== (body.previousJobId ?? null) && target.source?.runId !== body.requestId)
        conflict("目标 SKU 已有新版本，请刷新后确认");
      const segment = mask ? undefined : segmentation(ctx, batch, body.segmentationModelId);
      return submit(ctx, batch, [target], "LOCAL", body.expectedAspectRatio, {
        source: {
          ...ref,
          kind: "LOCAL",
          runId: body.requestId,
          message,
          part,
          maskHash: mask?.hash,
          protectHash: protect?.hash,
          segmentationModelId: segment?.modelId,
        },
        maskPath: mask?.path,
        protectPath: protect?.path,
        segmentation: segment,
      });
    });
    if (created) await enqueueOrMarkFailed(jobs, "generate");
    return reply.code(202).send({ batch: read(id), job: jobs[0] });
  });
  app.post("/api/v1/sku-batches/:batchId/skus/:skuId/retry", async (request, reply) => {
    const id = parameter(request, "batchId");
    const body = parseBody(RetrySkuBatchInput, request.body);
    const { jobs, created } = repository.writeTransaction(() =>
      retry(ctx, read(id), parameter(request, "skuId"), body),
    );
    if (created) await enqueueOrMarkFailed(jobs, "generate");
    return reply.code(202).send({ batch: read(id), job: jobs[0] });
  });
}
