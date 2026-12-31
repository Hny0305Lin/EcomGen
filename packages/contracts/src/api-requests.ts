import { MAX_PLANNING_RECIPES, MAX_STYLE_PLAN_SHOTS, MAX_STYLE_SHOTS } from "./limits.js";
import { Type, type Static } from "@sinclair/typebox";
import { AssetRole, EditTurnStatus, ImageAspectRatio, ImageOutputFormat, ImageQuality, ImageResolution, JobStatus, PlanningMode, PlatformTarget, PROVIDER_BASE_URL, ReferencePurpose, UserAssetKind } from "./enums.js";
import { EcomSuiteFile, EditReferenceAsset, EditTurn, Job, LayerBbox, LongImageExportConfig, ModelRef, PlanningConfigSnapshot, Project, ReferenceSelection } from "./api-schemas.js";
import { MAX_SUITE_FORGE_INSTRUCTION_LENGTH, MAX_SUITE_FORGE_NAME_LENGTH, MAX_SUITE_FORGE_SHOTS, MAX_SUITE_FORGE_SOURCES, MIN_SUITE_FORGE_SHOTS } from "./limits.js";
import { schemaRef } from "./ref.js";
import { MAX_FIXED_STORYBOARD_SHOTS } from "./reference-series.js";

export const TestProviderInput = Type.Object({ modelId: Type.String({ minLength: 1 }), kind: Type.Optional(Type.Union([Type.Literal("reasoning"), Type.Literal("image"), Type.Literal("segmentation")], { description: "segmentation probes the declared segmentation API with zero cost." })) }, { $id: "#/components/schemas/TestProviderInput" });
export type TestProviderInput = Static<typeof TestProviderInput>;

// 编辑时允许用新密钥试拉模型，省略时只复用固定地址下保存的密钥。
export const DiscoverProviderModelsInput = Type.Object({
  providerId: Type.Optional(Type.String({ format: "uuid", description: "Saved provider whose stored credentials should be used." })),
  baseUrl: Type.Optional(Type.Literal(PROVIDER_BASE_URL)),
  apiKey: Type.Optional(Type.String({ minLength: 1, description: "Overrides the saved provider's key; never returned in responses." })),
}, { $id: "#/components/schemas/DiscoverProviderModelsInput" });
export type DiscoverProviderModelsInput = Static<typeof DiscoverProviderModelsInput>;

export const DiscoverProviderModelsResult = Type.Object({
  models: Type.Array(Type.String(), { description: "Model IDs advertised by the provider's models endpoint, deduplicated and sorted." }),
  latencyMs: Type.Number(),
}, { $id: "#/components/schemas/DiscoverProviderModelsResult" });
export type DiscoverProviderModelsResult = Static<typeof DiscoverProviderModelsResult>;

export const CreateGenerationJobInput = Type.Object({
  storyboardItemIds: Type.Array(Type.String({ format: "uuid" }), { minItems: 1 }),
  generationBatchId: Type.Optional(Type.String({ format: "uuid" })),
  revision: Type.Optional(Type.String()),
  generationConfig: Type.Optional(Type.Object({
    imageResolution: Type.Optional(schemaRef(ImageResolution)),
    imageAspectRatio: Type.Optional(schemaRef(ImageAspectRatio)),
    quality: Type.Optional(schemaRef(ImageQuality, { description: "生图质量档位；仅 gpt-image 家族消费。缺省 high。" })),
    outputFormat: Type.Optional(schemaRef(ImageOutputFormat, { description: "产物图片格式；仅支持的模型会收到该参数，缺省 png。" })),
    candidateCount: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })),
    imageModel: Type.Optional(schemaRef(ModelRef)),
  })),
}, { $id: "#/components/schemas/CreateGenerationJobInput" });
export type CreateGenerationJobInput = Static<typeof CreateGenerationJobInput>;

export const UpdateEditSessionMemoryInput = Type.Object({ outputId: Type.Optional(Type.String({ format: "uuid" })), summary: Type.String(), constraints: Type.Array(Type.String()) }, { $id: "#/components/schemas/UpdateEditSessionMemoryInput" });
export type UpdateEditSessionMemoryInput = Static<typeof UpdateEditSessionMemoryInput>;

export const SelectEditSessionOutputInput = Type.Object({ outputId: Type.String({ format: "uuid" }) }, { $id: "#/components/schemas/SelectEditSessionOutputInput" });
export type SelectEditSessionOutputInput = Static<typeof SelectEditSessionOutputInput>;

export const ManualPlanningInput = Type.Object({ autoGenerate: Type.Optional(Type.Boolean({ description: "规划成功后仅为本次新增分镜自动创建生图任务，默认关闭。" })), planningMode: Type.Literal("MANUAL"), requestedTypes: Type.Optional(Type.Array(Type.String(), { minItems: 1 })), requestedSuiteShots: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 12, description: "手动规划可选的套图分镜 assetType 列表。" })), requestedFixedShotIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: MAX_FIXED_STORYBOARD_SHOTS, uniqueItems: true, description: "手动规划可选的固定分镜 ID 列表。" })), ecommerceSkillRecipeIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: MAX_PLANNING_RECIPES, uniqueItems: true })), userInstruction: Type.Optional(Type.String({ maxLength: 4000 })), candidatesPerType: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })), imageResolution: Type.Optional(schemaRef(ImageResolution)), imageAspectRatio: Type.Optional(schemaRef(ImageAspectRatio)), regenerationKey: Type.Optional(Type.String({ minLength: 1 })) }, { $id: "#/components/schemas/ManualPlanningInput" });
export type ManualPlanningInput = Static<typeof ManualPlanningInput>;

export const AiPlanningInput = Type.Object({ autoGenerate: Type.Optional(Type.Boolean({ description: "规划成功后仅为本次新增分镜自动创建生图任务，默认关闭。" })), planningMode: Type.Optional(schemaRef(PlanningMode)), requestedTypes: Type.Optional(Type.Array(Type.String())), requestedSuiteShots: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 12 })), requestedFixedShotIds: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: MAX_FIXED_STORYBOARD_SHOTS, uniqueItems: true })), imageTypes: Type.Optional(Type.Array(Type.String())), ecommerceSkillRecipeIds: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: MAX_PLANNING_RECIPES, uniqueItems: true })), userInstruction: Type.Optional(Type.String({ maxLength: 4000 })), candidatesPerType: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })), targetImageCount: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_STYLE_PLAN_SHOTS, description: "常规上限 12 张，仅逐图匹配参考图及所选配方所需的最低张数可超出。" })), autoInferenceCount: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_STYLE_SHOTS, description: "AI 规划中自动推理的分镜数，包含按参考图风格逐张规划的分镜。" })), referenceStyleCount: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_STYLE_SHOTS, description: "自动推理分镜中为每张上传参考图分别安排的风格分镜数。" })), dressFormAdultProps: Type.Optional(Type.Boolean({ description: "确认成人情趣主题并安排人台道具氛围图，仅适用于单选人台 AI 规划且图片上限至少为 9。" })), imageResolution: Type.Optional(schemaRef(ImageResolution)), imageAspectRatio: Type.Optional(schemaRef(ImageAspectRatio)), regenerationKey: Type.Optional(Type.String({ minLength: 1 })) }, { $id: "#/components/schemas/AiPlanningInput" });
export type AiPlanningInput = Static<typeof AiPlanningInput>;

export const CreateExportJobRequest = Type.Object({ outputIds: Type.Optional(Type.Array(Type.String({ format: "uuid" }), { description: "数组顺序即长图拼接顺序（用户可在导出时调整）；缺省时按分镜顺序拼接。" })), filenamePrefix: Type.Optional(Type.String()), platformTargets: Type.Optional(Type.Array(schemaRef(PlatformTarget))), longImage: Type.Optional(schemaRef(LongImageExportConfig, { description: "携带时导出额外包含长图与可选切片。" })) }, { $id: "#/components/schemas/CreateExportJobRequest" });
export type CreateExportJobRequest = Static<typeof CreateExportJobRequest>;

export const EditGenerationConfigInput = Type.Object({ reasoningProviderId: Type.String({ format: "uuid" }), reasoningModelId: Type.String({ minLength: 1 }), imageProviderId: Type.String({ format: "uuid" }), imageModelId: Type.String({ minLength: 1 }), imageResolution: Type.Optional(schemaRef(ImageResolution)), candidateCount: Type.Optional(Type.Integer({ minimum: 1, maximum: 4 })) }, { $id: "#/components/schemas/EditGenerationConfigInput" });
export type EditGenerationConfigInput = Static<typeof EditGenerationConfigInput>;

export const UploadAssetInput = Type.Object({ file: Type.String({ format: "binary" }), role: Type.Optional(schemaRef(AssetRole)), kind: Type.Optional(schemaRef(UserAssetKind)), purpose: Type.Optional(Type.Literal("SKU", { description: "SKU 图裂变专用上传，不计入项目素材库容量。" })) }, { $id: "#/components/schemas/UploadAssetInput" });
export const CopyLibraryAssetToProjectInput = Type.Object({ itemId: Type.String({ description: "Library item ID: 'asset:<uuid>' or 'output:<uuid>'." }), role: Type.Optional(schemaRef(AssetRole)), kind: Type.Optional(schemaRef(UserAssetKind)) }, { $id: "#/components/schemas/CopyLibraryAssetToProjectInput" });
export type CopyLibraryAssetToProjectInput = Static<typeof CopyLibraryAssetToProjectInput>;
/** 只改变资产库中的可见性。用来源 ID 和内容 hash 一起核对，避免误删同一位置的新图。 */
export const UpdateLibraryAssetsInput = Type.Object({
  items: Type.Array(Type.Object({
    id: Type.String({ minLength: 1, maxLength: 160 }),
    hash: Type.String({ minLength: 1, maxLength: 128 }),
  }), { minItems: 1, uniqueItems: true }),
  removed: Type.Boolean(),
}, { $id: "#/components/schemas/UpdateLibraryAssetsInput" });
export type UpdateLibraryAssetsInput = Static<typeof UpdateLibraryAssetsInput>;
export const UpdateAssetInput = Type.Object({ role: Type.Optional(schemaRef(AssetRole)), kind: Type.Optional(schemaRef(UserAssetKind)) }, { $id: "#/components/schemas/UpdateAssetInput" });
// version 必填：确认是并发敏感操作，缺少版本就失去乐观并发控制意义（旧页面可能覆盖新页面）。
export const ConfirmStoryboardInput = Type.Object({ generationBatchId: Type.Optional(Type.String({ format: "uuid" })), version: Type.Integer({ minimum: 1, description: "The storyboard version the client confirmed; must match the current version or the request is rejected with 409." }) }, { $id: "#/components/schemas/ConfirmStoryboardInput" });
export const GenerationJobsResponse = Type.Object({ jobs: Type.Array(schemaRef(Job)) }, { $id: "#/components/schemas/GenerationJobsResponse" });
export const EcomTemplateItem = Type.Object({
  id: Type.String(), upstreamNumber: Type.Integer(), name: Type.String(), keywords: Type.Array(Type.String()), trigger_phrases: Type.Array(Type.String()),
  prompt_template: Type.Record(Type.String(), Type.String()), defaults: Type.Record(Type.String(), Type.String()), category_tips: Type.Record(Type.String(), Type.String()),
  defaultSize: Type.Union([Type.Literal("1024x1024"), Type.Literal("1024x1536")]),
  variants: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
}, { $id: "#/components/schemas/EcomTemplateItem" });
export const EcomTemplatesResponse = Type.Object({ source: Type.Object({ repository: Type.String({ format: "uri" }), commit: Type.String(), sourcePath: Type.String() }), items: Type.Array(schemaRef(EcomTemplateItem)) }, { $id: "#/components/schemas/EcomTemplatesResponse" });
export const TestProviderConnectionResult = Type.Object({ ok: Type.Boolean(), providerId: Type.String({ format: "uuid" }), modelId: Type.String(), kind: Type.String(), latencyMs: Type.Number(), models: Type.Union([Type.Array(Type.String()), Type.Null()]), modelAvailable: Type.Union([Type.Boolean(), Type.Null()]) }, { $id: "#/components/schemas/TestProviderConnectionResult" });
export const PlanningConfigSnapshotList = Type.Array(schemaRef(PlanningConfigSnapshot), { $id: "#/components/schemas/PlanningConfigSnapshotList" });
export const ApplyPlanningConfigSnapshotResult = Type.Object({ project: schemaRef(Project), snapshot: schemaRef(PlanningConfigSnapshot) }, { $id: "#/components/schemas/ApplyPlanningConfigSnapshotResult" });
export const EditReferenceAssetList = Type.Object({ items: Type.Array(schemaRef(EditReferenceAsset)), suggestedSelections: Type.Array(schemaRef(ReferenceSelection)) }, { $id: "#/components/schemas/EditReferenceAssetList" });
export const UploadEditReferenceAssetInput = Type.Object({ file: Type.String({ format: "binary" }), purpose: schemaRef(ReferencePurpose) }, { $id: "#/components/schemas/UploadEditReferenceAssetInput" });
export const CreateEditTurnInput = Type.Object({ baseOutputId: Type.Optional(Type.String({ format: "uuid" })), message: Type.String({ maxLength: 4000 }), annotations: Type.Optional(Type.String()), ecommerceSkillRecipeIds: Type.Optional(Type.String({ description: "JSON array of one selected edit recipe ID." })), editMask: Type.Optional(Type.String({ format: "binary" })), protectMask: Type.Optional(Type.String({ format: "binary" })), referenceSelections: Type.Optional(Type.String()) }, { $id: "#/components/schemas/CreateEditTurnInput" });
export const EditTurnQueuedResponse = Type.Object({ turnId: Type.String({ format: "uuid" }), planJobId: Type.String({ format: "uuid" }), status: schemaRef(EditTurnStatus) }, { $id: "#/components/schemas/EditTurnQueuedResponse" });
export const ApproveEditTurnResponse = Type.Object({ job: schemaRef(Job), turn: schemaRef(EditTurn) }, { $id: "#/components/schemas/ApproveEditTurnResponse" });

// AI 分层导出：plan 请求为空体（识别结果按 output 内容 hash 缓存）；
// export 请求携带用户勾选的元素与手动框选，元素顺序即图层顺序。
export const CreateLayerPlanInput = Type.Object({ regenerationKey: Type.Optional(Type.String({ minLength: 1, description: "Unique key for an intentional re-recognition run." })) }, { $id: "#/components/schemas/CreateLayerPlanInput" });
export type CreateLayerPlanInput = Static<typeof CreateLayerPlanInput>;

// prompt 元素来自用户输入的元素名称（无需画框与视觉识别）；manual 必须带画框；auto 必须来自已成功的识别方案。
export const CreateLayerExportElement = Type.Object({ id: Type.String({ minLength: 1, maxLength: 64 }), name: Type.String({ minLength: 1, maxLength: 60 }), source: Type.Union([Type.Literal("auto"), Type.Literal("manual"), Type.Literal("prompt")]), promptEn: Type.Optional(Type.String({ minLength: 1, maxLength: 80, description: "English segmentation prompt for auto elements; the API copies it from the referenced plan, so clients usually omit it." })), bbox: Type.Optional(schemaRef(LayerBbox)) }, { $id: "#/components/schemas/CreateLayerExportElement", description: "Manual elements must carry the normalized bbox drawn on the canvas; prompt elements come from user-typed element names and need no bbox or recognition plan." });
export type CreateLayerExportElement = Static<typeof CreateLayerExportElement>;

export const CreateLayerExportInput = Type.Object({ elements: Type.Array(schemaRef(CreateLayerExportElement), { minItems: 1, maxItems: 32 }), includeBackground: Type.Optional(Type.Boolean({ default: true, description: "Generate a holed background layer under the element layers." })), planId: Type.Optional(Type.String({ format: "uuid", description: "The recognition plan the auto elements were selected from; rejected if the plan has since changed." })) }, { $id: "#/components/schemas/CreateLayerExportInput" });
export type CreateLayerExportInput = Static<typeof CreateLayerExportInput>;

// 模特选角：参考脸以 multipart 上传（可选身份基准）。有参考脸时它是后续定妆照生成的唯一身份锚点。
export const UploadModelReferenceFaceInput = Type.Object({ file: Type.String({ format: "binary", description: "同一人正面清晰人像，仅支持图片文件。" }) }, { $id: "#/components/schemas/UploadModelReferenceFaceInput" });
export type UploadModelReferenceFaceInput = Static<typeof UploadModelReferenceFaceInput>;

// 套图工坊（suite forge）：一次运行把用户上传的爆款套图反推为可复用的套图模板。
// 该任务不绑定项目，源图以 multipart 文件随请求上传；provider/model 由用户在页面自选，服务端校验视觉能力。
export const CreateSuiteForgeJobInput = Type.Object({
  providerId: Type.String({ format: "uuid" }),
  modelId: Type.String({ minLength: 1 }),
  files: Type.Optional(Type.Array(Type.String({ format: "binary" }), { maxItems: MAX_SUITE_FORGE_SOURCES, description: "新上传的源图。没有复用任务时至少上传一张。" })),
  sourceJobId: Type.Optional(Type.String({ format: "uuid", description: "复用此套图反推任务已保存的源图，无需重新上传。" })),
  sourceOrder: Type.Optional(Type.Array(Type.String({ pattern: "^(source|upload):[0-9]+$" }), { minItems: 1, maxItems: MAX_SUITE_FORGE_SOURCES, description: "最终源图顺序。source:N 引用 sourceJobId 的第 N 张源图，upload:N 引用本次上传的第 N 张图片，索引从 0 开始。multipart 中传 JSON 数组。省略时按原任务源图、本次上传顺序组合。" })),
  name: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_SUITE_FORGE_NAME_LENGTH })),
  l1: Type.Optional(Type.String({ minLength: 1 })),
  l2: Type.Optional(Type.String({ minLength: 1 })),
  leaf: Type.Optional(Type.String({ minLength: 1 })),
  productFamily: Type.Optional(Type.String()),
  targetShotCount: Type.Optional(Type.Integer({ minimum: MIN_SUITE_FORGE_SHOTS, maximum: MAX_SUITE_FORGE_SHOTS })),
  userInstruction: Type.Optional(Type.String({ maxLength: MAX_SUITE_FORGE_INSTRUCTION_LENGTH, description: "额外反推要求，例如只保留某个卖点结构。" })),
  idempotencyKey: Type.Optional(Type.String({ minLength: 1 })),
}, { $id: "#/components/schemas/CreateSuiteForgeJobInput" });
export type CreateSuiteForgeJobInput = Static<typeof CreateSuiteForgeJobInput>;

// 反推结果草稿：worker 产出后先落草稿，用户在前端预览确认后才写入 user_suites。
export const SuiteForgeResult = Type.Object({
  jobId: Type.String({ format: "uuid" }),
  status: Type.Union([Type.Literal("DRAFT"), Type.Literal("COMMITTED")]),
  suite: schemaRef(EcomSuiteFile),
  suiteId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.Optional(Type.String({ format: "date-time" })),
}, { $id: "#/components/schemas/SuiteForgeResult" });
export type SuiteForgeResult = Static<typeof SuiteForgeResult>;

// commit 请求体直接复用 EcomSuiteFile（与 POST /suites、PATCH /suites/:suiteId 一致）：
// 前端把预览面板里编辑后的整份套图回传，服务端校验通过后覆盖草稿并写入 user_suites。
// id 由服务端裁决，客户端传入的 id 仅在未被占用时沿用。

// 已产出草稿的摘要。跑完但未入库的套图只存在于 suite_forge_results，
// 没有这个列表前端就无从回到历史反推结果。
export const SuiteForgeDraftSummary = Type.Object({
  name: Type.String(),
  l1: Type.String(),
  l2: Type.String(),
  leaf: Type.String(),
  shotCount: Type.Integer({ minimum: 0 }),
  suiteId: Type.Union([Type.String(), Type.Null()], { description: "已入库的套图 ID；仍为草稿时为 null。" }),
}, { $id: "#/components/schemas/SuiteForgeDraftSummary" });
export type SuiteForgeDraftSummary = Static<typeof SuiteForgeDraftSummary>;

// 最近反推任务：包含运行中与失败的任务，因此不等同于草稿列表。
export const SuiteForgeJobSummary = Type.Object({
  jobId: Type.String({ format: "uuid" }),
  status: schemaRef(JobStatus),
  progress: Type.Integer({ minimum: 0, maximum: 100 }),
  cancelRequested: Type.Boolean(),
  error: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
  draft: Type.Union([schemaRef(SuiteForgeDraftSummary), Type.Null()], { description: "反推成功后的草稿摘要；未产出时为 null。" }),
}, { $id: "#/components/schemas/SuiteForgeJobSummary" });
export type SuiteForgeJobSummary = Static<typeof SuiteForgeJobSummary>;

export const SuiteForgeJobList = Type.Object({
  items: Type.Array(schemaRef(SuiteForgeJobSummary)),
}, { $id: "#/components/schemas/SuiteForgeJobList" });
export type SuiteForgeJobList = Static<typeof SuiteForgeJobList>;
