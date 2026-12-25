import { randomUUID } from "node:crypto";
import { isSeriesTruth, SERIES_SHOTS, seriesImageInputLimit, socialShotDefinition, type ModelSpec, type ReferenceSeriesInput, type SeriesEvidence } from "@ecomgen/contracts";
import { requestFingerprint, type AssetRecord, type ProjectRecord } from "@ecomgen/core";
import type { ApiContext } from "./context.js";
import { ApiError } from "./errors.js";
import { verifyModel } from "./helpers.js";

const VISIBLE_STRUCTURE = /^(?:(?:正面|背面|前|后|左|右|上部|下部|内侧|外侧|双侧)?(?:领口|袖口|肩带|肩缝|袖缝|侧缝|后背|背部|下摆|腰头|裤脚|裤口|袖口|罩杯|扣件|背扣|背钩|挂钩|排扣|纽扣|拉链|口袋|袋口|搭扣|调节扣|接缝|缝线|走线|包边|拼接|褶皱|褶裥|纽孔|开衩|绑带|系带|横条纹|条纹|印花|图案|标签|标识|织纹|纹理|面料)(?:包边|走线|缝线|接缝|轮廓|开口|剪裁|拼接|扣件|调节扣|系带|纹理|纹路|图案|印花|覆盖范围)?|neckline(?: binding)?|shoulder strap|adjuster|hem(?: stitching)?|seam|stitching|zipper|hook|button|clasp|pocket|label|fabric texture|print)$/iu;

export function validateSeriesEvidence(evidence: SeriesEvidence[], project: ProjectRecord): SeriesEvidence[] {
  const normalized = evidence.map((entry) => ({ ...entry, label: entry.label.trim() }));
  for (const entry of normalized) {
    const verified = project.verifiedFacts.includes(entry.label);
    const prohibited = project.prohibitedClaims.some((claim) => claim.trim() && entry.label.toLowerCase().includes(claim.trim().toLowerCase()));
    if (prohibited || (!verified && !VISIBLE_STRUCTURE.test(entry.label))) {
      throw new ApiError(400, "VALIDATION_ERROR", `「${entry.label}」请改填简短的可见结构名称，如「领口包边」，或使用已在项目中核实的原文`);
    }
  }
  if (normalized.length === 2) {
    const [first, second] = normalized;
    if (first!.label === second!.label || (first!.assetId === second!.assetId && Math.hypot(first!.x - second!.x, first!.y - second!.y) < 0.04)) {
      throw new ApiError(400, "VALIDATION_ERROR", "两张细节图需要标注不同的可见部位");
    }
  }
  return normalized;
}

/** 文案和出图在入队前共用项目归属、同款证据与参考用途检查。 */
export function resolveSeriesAssets(ctx: ApiContext, project: ProjectRecord, sources: ReferenceSeriesInput["sources"], social: boolean) {
  const assetsById = new Map(ctx.repository.listAssets(project.id).map((asset) => [asset.id, asset]));
  const productCount = sources.filter((source) => isSeriesTruth(source.role)).length;
  if (new Set(sources.map(source => source.assetId)).size !== sources.length || productCount === 0 || (!social && (sources.length < 3 || (sources.length === 6 && productCount !== 1)))) {
    throw new ApiError(400, "VALIDATION_ERROR", "请提供同款商品图和不同参考素材，最多可选择六张图");
  }
  return sources.map((source) => {
    const asset = assetsById.get(source.assetId);
    const socialReference = social && !isSeriesTruth(source.role);
    const compatible = socialReference ? asset?.role === (source.role === "LAYOUT" ? "LAYOUT_REFERENCE" : "STYLE_REFERENCE")
      : isSeriesTruth(source.role) ? asset?.role === "PRODUCT_TRUTH" : asset?.role !== "PRODUCT_TRUTH";
    if (!asset?.mimeType.startsWith("image/") || !compatible) {
      throw new ApiError(400, "VALIDATION_ERROR", "素材必须归属当前项目，且商品真值与参考图的项目分类必须匹配");
    }
    return asset satisfies AssetRecord;
  });
}

export function prepareReferenceSeries(ctx: ApiContext, project: ProjectRecord, input: ReferenceSeriesInput, instruction: string, idempotencyKey: unknown) {
  const assets = resolveSeriesAssets(ctx, project, input.sources, Boolean(input.socialCard));
  const roles = new Map(input.sources.map((source) => [source.assetId, source.role]));
  let modelIdentity: { name: string; spec: ModelSpec; notes: string } | undefined;
  if (input.modelId) {
    if (input.genericModel) throw new ApiError(400, "VALIDATION_ERROR", "选择模特库身份档案后，请关闭通用成人模特");
    const model = ctx.repository.getModel(input.modelId);
    const modelSource = input.sources.filter((source) => source.role === "MODEL");
    const selectedPortrait = model ? ctx.repository.listModelPortraits(model.id).find((portrait) => portrait.selected) : undefined;
    const portraitAsset = modelSource.length === 1 ? assets.find(asset => asset.id === modelSource[0]!.assetId) : undefined;
    if (!model || !selectedPortrait || !portraitAsset || portraitAsset.hash !== selectedPortrait.hash) {
      throw new ApiError(400, "VALIDATION_ERROR", "所选模特的定妆照已变化或缺失，请重新从模特库添加");
    }
    if (!["EARLY_20S", "LATE_20S", "EARLY_30S", "MID_30S", "MID_40S", "SENIOR"].includes(model.spec.age)) {
      throw new ApiError(400, "VALIDATION_ERROR", "系列图中的模特必须为成人，请先调整模特库年龄设定");
    }
    modelIdentity = { name: model.name, spec: model.spec, notes: model.notes };
  }
  for (const entry of input.evidence) {
    const role = roles.get(entry.assetId);
    if (role !== "FRONT" && role !== "BACK" && role !== "DETAIL" && role !== "PRODUCT") {
      throw new ApiError(400, "VALIDATION_ERROR", "引线和细节必须指向实际同款商品照片");
    }
  }
  const socialCard = input.socialCard;
  if (socialCard && ((socialCard.system === "EDITORIAL" && socialCard.theme !== "CHALK" && socialCard.theme !== "BERRY") || (socialCard.system === "SWISS" && socialCard.theme !== "SLATE" && socialCard.theme !== "MOSS"))) {
    throw new ApiError(400, "VALIDATION_ERROR", "所选主题必须属于当前视觉系统");
  }
  if (socialCard && input.shotIds.length !== socialCard.pageCount) {
    throw new ApiError(400, "VALIDATION_ERROR", "小红书图文页数必须与已编辑大纲的页面数量一致");
  }
  const selectedShots = input.shotIds;
  const allowed = new Set(SERIES_SHOTS.filter((shot) => socialCard ? socialShotDefinition(shot.id, input.family) : input.family === "APPAREL" || !shot.model || shot.id === "cover").map((shot) => shot.id));
  if (socialCard?.photoDirection && input.family !== "APPAREL") throw new ApiError(400, "VALIDATION_ERROR", "穿搭图片方向需要服饰类分镜");
  if (selectedShots.some((id) => !allowed.has(id))) throw new ApiError(400, "VALIDATION_ERROR", "包含当前类目不支持的镜头");
  verifyModel(ctx.repository, project.reasoningProviderId, project.reasoningModelId, "reasoning");
  verifyModel(ctx.repository, project.imageProviderId, project.imageModelId, "image");
  const imageModel = ctx.repository.getProvider(project.imageProviderId!)!.models.find((entry) => entry.id === project.imageModelId)!;
  const snapshot = {
    ...input,
    shotIds: selectedShots,
    evidence: validateSeriesEvidence(input.evidence, project),
    inputLimit: seriesImageInputLimit(imageModel),
    ...(modelIdentity ? { modelIdentity } : {}),
    project,
    assets,
  };
  const fingerprint = requestFingerprint({
    type: "PLAN", projectId: project.id, instruction, input: { ...input, evidence: snapshot.evidence, modelIdentity },
    projectRevision: project.planningRevision, imageModel, assets: assets.map(({ id, hash }) => ({ id, hash })), idempotencyKey,
  });
  return ctx.repository.writeTransaction(() => {
    const existing = ctx.repository.listJobs(project.id).find((job) => job.requestFingerprint === fingerprint && job.status !== "CANCELLED");
    if (existing) return { job: existing, reused: true };
    const job = ctx.repository.createJob({
      id: randomUUID(), projectId: project.id, storyboardItemId: null, type: "PLAN", input: { referenceSeries: snapshot, userInstruction: instruction },
      requestFingerprint: fingerprint, providerId: project.reasoningProviderId, modelId: project.reasoningModelId,
      estimatedCost: { status: "UNKNOWN", unit: "provider-defined" },
    });
    return { job, reused: false };
  });
}
