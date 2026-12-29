import { Type, type Static } from "@sinclair/typebox";
import { ImageAspectRatio, ImageResolution } from "./enums.js";
import { schemaRef } from "./ref.js";

export const SkuBatchCategory = Type.Union([
  Type.Literal("GENERAL"),
  Type.Literal("PHONE"),
  Type.Literal("APPAREL"),
  Type.Literal("COMPUTER"),
  Type.Literal("PET"),
], {
  $id: "#/components/schemas/SkuBatchCategory",
});
export type SkuBatchCategory = Static<typeof SkuBatchCategory>;
export const SkuBatchComposition = Type.Union([Type.Literal("PRESERVE_COMPOSITION"), Type.Literal("RECOMPOSE_SCENE"), Type.Literal("RECOLOR")], {
  $id: "#/components/schemas/SkuBatchComposition",
});
export type SkuBatchComposition = Static<typeof SkuBatchComposition>;

/** 让工作台预览和实际发送的主体约束逐行一致，避免把首款商品名写进共享场景。 */
export function skuSubjectInstruction(name: string): string {
  return "保持「" + name + "」商品主体完全不变，只更换背景、场景或环境风格。";
}

export const SkuBatchStatus = Type.Union(
  [
    Type.Literal("DRAFT"),
    Type.Literal("PRECHECKED"),
    Type.Literal("QUEUED"),
    Type.Literal("RUNNING"),
    Type.Literal("AWAITING_CONFIRMATION"),
    Type.Literal("PARTIAL"),
    Type.Literal("SUCCEEDED"),
    Type.Literal("FAILED"),
  ],
  { $id: "#/components/schemas/SkuBatchStatus" },
);
export type SkuBatchStatus = Static<typeof SkuBatchStatus>;
const uuid = Type.String({ format: "uuid" });
const originalColor = Type.String({ minLength: 1, maxLength: 100, description: "换色批次主图中的商品原色，目标色由各行 variant 指定" });
const nullableText = Type.Union([Type.String(), Type.Null()]);
/** 来源随每次授权和成品保存，同一张历史图可以产生多轮裂变。 */
export const SkuSource = Type.Object(
  {
    kind: Type.Union([Type.Literal("TEMPLATE"), Type.Literal("LOCAL")]),
    runId: uuid,
    skuId: uuid,
    skuCode: Type.String(),
    hash: Type.String(),
    outputId: Type.Optional(uuid),
    assetId: Type.Optional(uuid),
    message: Type.Optional(Type.String()),
    part: Type.Optional(Type.String()),
    maskHash: Type.Optional(Type.String()),
    protectHash: Type.Optional(Type.String()),
    segmentationModelId: Type.Optional(Type.String()),
  },
  { $id: "#/components/schemas/SkuSource" },
);
export type SkuSource = Static<typeof SkuSource>;
export const SkuProcessing = Type.Object(
  {
    providerWidth: Type.Integer(),
    providerHeight: Type.Integer(),
    padded: Type.Boolean(),
    protection: Type.Union([Type.Literal("REFERENCE"), Type.Literal("MASK_LOCKED"), Type.Literal("CUTOUT")]),
  },
  { $id: "#/components/schemas/SkuProcessing" },
);
export type SkuProcessing = Static<typeof SkuProcessing>;
/** 行状态取自最近一次授权的任务，历史成品独立保留。 */
export const SkuBatchSku = Type.Object(
  {
    jobId: Type.Union([uuid, Type.Null()]),
    source: Type.Optional(schemaRef(SkuSource)),
    requestedAspectRatio: Type.Optional(schemaRef(ImageAspectRatio)),
    progress: Type.Number(),
    retryable: Type.Boolean(),
    id: Type.String({ format: "uuid" }),
    skuCode: Type.String({ minLength: 1, maxLength: 100 }),
    name: Type.String({ minLength: 1, maxLength: 160 }),
    variant: Type.Union([Type.String({ maxLength: 300 }), Type.Null()]),
    assetIds: Type.Array(Type.String({ format: "uuid" }), { minItems: 1, maxItems: 6 }),
    storyboardItemId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    status: Type.Union([
      Type.Literal("READY"),
      Type.Literal("BLOCKED"),
      Type.Literal("QUEUED"),
      Type.Literal("RUNNING"),
      Type.Literal("SUCCEEDED"),
      Type.Literal("FAILED"),
      Type.Literal("CANCELLED"),
    ]),
    error: Type.Union([Type.String(), Type.Null()]),
  },
  { $id: "#/components/schemas/SkuBatchSku" },
);
export type SkuBatchSku = Static<typeof SkuBatchSku>;
export const SkuBatch = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    projectId: Type.String({ format: "uuid" }),
    category: schemaRef(SkuBatchCategory),
    composition: schemaRef(SkuBatchComposition),
    status: schemaRef(SkuBatchStatus),
    sceneDescription: Type.String({ maxLength: 4000 }),
    sceneReferenceAssetIds: Type.Array(Type.String({ format: "uuid" }), { maxItems: 6 }),
    previewSkuId: Type.Union([Type.String({ format: "uuid" }), Type.Null()]),
    previewConfirmed: Type.Boolean(),
    imageResolution: schemaRef(ImageResolution),
    imageAspectRatio: schemaRef(ImageAspectRatio),
    preflight: Type.Object({
      originalColor: Type.Optional(originalColor),
      modelId: nullableText,
      providerId: nullableText,
      imageApiKind: nullableText,
      limit: Type.Integer(),
      assets: Type.Array(Type.Object({ id: uuid, name: Type.String(), hash: Type.String(), role: Type.String() })),
    }),
    estimatedCost: Type.Object({
      status: Type.Literal("UNKNOWN"),
      imageCount: Type.Integer(),
      unit: Type.Literal("provider-defined"),
    }),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
    skus: Type.Array(schemaRef(SkuBatchSku)),
  },
  { $id: "#/components/schemas/SkuBatch" },
);
export type SkuBatch = Static<typeof SkuBatch>;
/** 全局历史列表使用的轻量项目标识，批次仍保留项目作为执行上下文。 */
export const SkuBatchHistoryItem = Type.Intersect([
  schemaRef(SkuBatch),
  Type.Object({ projectName: Type.String({ minLength: 1 }) }),
], { $id: "#/components/schemas/SkuBatchHistoryItem" });
export type SkuBatchHistoryItem = Static<typeof SkuBatchHistoryItem>;
export const SkuBatchHistoryList = Type.Object({ items: Type.Array(schemaRef(SkuBatchHistoryItem)) }, { $id: "#/components/schemas/SkuBatchHistoryList" });
export type SkuBatchHistoryList = Static<typeof SkuBatchHistoryList>;
export const CreateSkuBatchInput = Type.Object(
  {
    category: schemaRef(SkuBatchCategory),
    composition: Type.Optional(schemaRef(SkuBatchComposition)),
    originalColor: Type.Optional(originalColor),
    sceneDescription: Type.String({
      maxLength: 4000,
      description: "换色与局部编辑时留空，常规场景生成与 sceneReferenceAssetIds 至少提供一种共同场景来源",
    }),
    sceneReferenceAssetIds: Type.Optional(
      Type.Array(Type.String({ format: "uuid" }), { maxItems: 6, uniqueItems: true }),
    ),
    localOnly: Type.Optional(Type.Boolean()),
    previewSkuCode: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    imageResolution: Type.Optional(schemaRef(ImageResolution)),
    imageAspectRatio: Type.Optional(schemaRef(ImageAspectRatio)),
    skus: Type.Array(
      Type.Object({
        skuCode: Type.Optional(
          Type.String({ maxLength: 100, description: "选填，留空时按行自动编号并避开本批次已有编号" }),
        ),
        name: Type.String({ minLength: 1, maxLength: 160 }),
        variant: Type.Optional(Type.String({ maxLength: 300 })),
        assetIds: Type.Array(Type.String({ format: "uuid" }), { minItems: 1, maxItems: 6, uniqueItems: true }),
      }),
      { minItems: 1, maxItems: 100 },
    ),
  },
  { $id: "#/components/schemas/CreateSkuBatchInput", additionalProperties: false },
);
export type CreateSkuBatchInput = Static<typeof CreateSkuBatchInput>;

/** 先预留所有手填编号，让预览选择与服务端落库使用相同的批内编号。 */
export function resolveSkuCodes(rows: readonly { skuCode?: string }[]): string[] {
  const codes = rows.map((row) => row.skuCode?.trim() ?? "");
  const reserved = new Set(codes.map((code) => code.toUpperCase()));
  let next = 1;
  return codes.map((code, index) => {
    if (code) return code;
    next = Math.max(next, index + 1);
    let generated: string;
    do {
      generated = "SKU-" + String(next++).padStart(2, "0");
    } while (reserved.has(generated));
    return generated;
  });
}

/** 样图确认必须指向用户看过的那次成功任务。 */
export const ConfirmSkuBatchInput = Type.Object(
  {
    action: Type.Union([
      Type.Literal("PREVIEW"),
      Type.Literal("DIRECT"),
      Type.Literal("REMAINING"),
      Type.Literal("TEMPLATE"),
    ]),
    templateOutputId: Type.Optional(uuid),
    colorPrompts: Type.Optional(Type.Array(
      Type.Object({ skuId: uuid, prompt: Type.String({ minLength: 1, maxLength: 4000 }) }, { additionalProperties: false }),
      { minItems: 1, maxItems: 100, description: "换色批次首次授权时，按行 ID 提交逐色确认的完整提示词" },
    )),
    requestId: Type.Optional(uuid),
    segmentationModelId: Type.Optional(Type.String()),
    expectedAspectRatio: Type.Optional(schemaRef(ImageAspectRatio)),
    authorizeCharges: Type.Literal(true),
    imageCount: Type.Integer({ minimum: 1, maximum: 100 }),
    previewJobId: Type.Optional(uuid),
  },
  { $id: "#/components/schemas/ConfirmSkuBatchInput", additionalProperties: false },
);
export type ConfirmSkuBatchInput = Static<typeof ConfirmSkuBatchInput>;
export const RetrySkuBatchInput = Type.Object(
  {
    authorizeCharges: Type.Literal(true),
    previousJobId: uuid,
    expectedAspectRatio: Type.Optional(schemaRef(ImageAspectRatio)),
  },
  {
    $id: "#/components/schemas/RetrySkuBatchInput",
    additionalProperties: false,
  },
);
export type RetrySkuBatchInput = Static<typeof RetrySkuBatchInput>;

/** 局部编辑的 multipart 文本字段与上传文件分开验证。 */
export const SkuEditFields = Type.Object(
  {
    sourceKind: Type.Union([Type.Literal("ASSET"), Type.Literal("OUTPUT")]),
    sourceId: uuid,
    sourceSkuId: uuid,
    requestId: uuid,
    previousJobId: Type.Optional(uuid),
    authorizeCharges: Type.Literal("true"),
    expectedAspectRatio: schemaRef(ImageAspectRatio),
    message: Type.String({ minLength: 1, maxLength: 2000 }),
    part: Type.Optional(Type.String({ maxLength: 200 })),
    segmentationModelId: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type SkuEditFields = Static<typeof SkuEditFields>;
export const SkuEditInput = Type.Object(
  {
    ...SkuEditFields.properties,
    editMask: Type.Optional(Type.String({ format: "binary" })),
    protectMask: Type.Optional(Type.String({ format: "binary" })),
  },
  { $id: "#/components/schemas/SkuEditInput", additionalProperties: false },
);

/** 用最简整数比检查实际画布。 */
export function skuRatioUnits(ratio: ImageAspectRatio): [number, number] | undefined {
  if (ratio === "AUTO") return;
  const [w, h] = ratio.split(":").map(Number);
  if (!w || !h) return;
  return ratio === "21:9" ? [7, 3] : [w, h];
}
