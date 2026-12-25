import { Type, type Static } from "@sinclair/typebox";
import type { ImageAspectRatio, StoryboardShotRole } from "./enums.js";
import { imageModelInputLimit } from "./image-model-params.js";

export const SERIES_SOURCE_LABELS = {
  PRODUCT: "商品照（角度未标注）", FRONT: "同款正面", BACK: "同款背面", DETAIL: "同款细节",
  TRY_ON: "同款成人试穿 · 可参考模特", MODEL: "成人模特参考 · 已获授权", POSE: "姿态参考",
  STYLE: "风格参考", LAYOUT: "版式参考", COPY: "文案语气参考",
} as const;

const SourceRole = Type.Union(Object.keys(SERIES_SOURCE_LABELS).map((role) => Type.Literal(role as keyof typeof SERIES_SOURCE_LABELS)));
export type SeriesSourceRole = Static<typeof SourceRole>;
export const isSeriesTruth = (role: SeriesSourceRole): boolean => role === "PRODUCT" || role === "FRONT" || role === "BACK" || role === "DETAIL" || role === "TRY_ON";

const AssetId = Type.String({ format: "uuid" });
const Coordinate = Type.Number({ minimum: 0, maximum: 1 });
const HexColor = Type.String({ pattern: "^#[A-Fa-f0-9]{6}$" });
const Source = Type.Object({ assetId: AssetId, role: SourceRole });
const Evidence = Type.Object({
  assetId: AssetId,
  label: Type.String({ minLength: 1, maxLength: 28, pattern: "\\S" }),
  x: Coordinate,
  y: Coordinate,
});
export type SeriesEvidence = Static<typeof Evidence>;
const Annotations = Type.Array(Evidence, { maxItems: 2 });

export const ReferenceSeriesInput = Type.Object({
  sources: Type.Array(Source, { minItems: 1, maxItems: 6 }),
  socialCard: Type.Optional(Type.Object({
    system: Type.Union([Type.Literal("EDITORIAL"), Type.Literal("SWISS")]),
    theme: Type.Union([Type.Literal("CHALK"), Type.Literal("SLATE"), Type.Literal("BERRY"), Type.Literal("MOSS")]),
    pageCount: Type.Integer({ minimum: 3, maximum: 9 }),
    photoDirection: Type.Optional(Type.Union([Type.Literal("MIRROR"), Type.Literal("DAILY")])),
    coverStyle: Type.Optional(Type.Union([Type.Literal("PHOTO"), Type.Literal("WARM"), Type.Literal("NEON"), Type.Literal("HAND")])),
    coverTitle: Type.Optional(Type.String({ maxLength: 20, pattern: "^[^\\r\\n]*$", description: "仅用于封面排版的短句，空字符串表示不印标题，与发布标题独立。" })),
  })),
  modelId: Type.Optional(Type.String({ format: "uuid", description: "选用模特库身份档案；需同时提供该模特当前选定的定妆照作为 MODEL 素材。" })),
  evidence: Annotations,
  autoGenerate: Type.Boolean(),
  genericModel: Type.Boolean(),
  family: Type.Union([Type.Literal("APPAREL"), Type.Literal("GENERAL")]),
  shotIds: Type.Array(Type.String(), { minItems: 1, maxItems: 13, uniqueItems: true }),
}, { $id: "#/components/schemas/ReferenceSeriesInput" });
export type ReferenceSeriesInput = Static<typeof ReferenceSeriesInput>;
export type SocialCard = NonNullable<ReferenceSeriesInput["socialCard"]>;

/** 同一份分镜定义用于页面预览和规划，避免竖版任务沿用横构图或静物页带入人像。 */
export function socialShotDefinition(id: string, family: ReferenceSeriesInput["family"]): SeriesShotDefinition | undefined {
  const shot = SERIES_SHOTS.find((entry) => entry.id === id);
  if (!shot) return undefined;
  if (family === "GENERAL" && shot.model) {
    const view = productViews[id];
    if (!view) return undefined;
    return { ...shot, ratio: "3:4", model: false, template: "hero-image", label: view[0], intent: view[1] };
  }
  return { ...shot, ratio: "3:4" };
}

const productViews: Record<string, [string, string]> = {
  cover: ["商品封面", "单品居中，留出呼吸空间"],
  full: ["商品全景", "完整呈现商品外形和比例"],
  half: ["局部构图", "拉近拍摄原图可辨认的局部形状"],
  phone: ["手机随拍", "自然光下的桌面手机随拍，保留真实比例"],
};

export const SeriesShot = Type.Object({
  planJobId: AssetId,
  shotId: Type.String(),
  intent: Type.String(),
  execution: Type.Union([Type.Literal("SOURCE"), Type.Literal("GENERATE")]),
  sourceId: Type.Optional(AssetId),
  inputs: Type.Array(Source),
  annotations: Annotations,
  background: HexColor,
  contentChannel: Type.Boolean(),
  blocked: Type.Optional(Type.String()),
}, { $id: "#/components/schemas/SeriesShot" });
export type SeriesShot = Static<typeof SeriesShot>;
export const SeriesAnnotations = Type.Array(Evidence, { maxItems: 2, $id: "#/components/schemas/SeriesAnnotations" });

export interface SeriesShotDefinition {
  id: string;
  label: string;
  intent: string;
  template: string;
  role: StoryboardShotRole;
  ratio: ImageAspectRatio;
  source?: "FRONT" | "BACK" | "MACRO" | "DETAIL_1" | "DETAIL_2" | "STRUCTURE";
  model?: boolean;
  content?: boolean;
}

/** 系列图镜头定义与顺序；工作台固定分镜范围由 FIXED_STORYBOARD_SHOTS 单独声明。 */
export const SERIES_SHOTS: readonly SeriesShotDefinition[] = [
  { id: "half", label: "半身上身", intent: "首屏，腰部以上正面构图，展示上身局部和商品轮廓", template: "model-showcase", role: "HERO", ratio: "3:4", model: true },
  { id: "front", label: "商品正面", intent: "正视，辨认正面轮廓和结构", template: "hero-image", role: "HERO", ratio: "3:4", source: "FRONT" },
  { id: "back", label: "商品背面", intent: "背视，辨认背面覆盖和结构", template: "flat-lay", role: "DETAIL", ratio: "3:4", source: "BACK" },
  { id: "full", label: "全身上身", intent: "完整站姿，保留头脚空间，展示整体比例", template: "try-on-virtual", role: "SCENE", ratio: "2:3", model: true },
  { id: "macro", label: "材质微距", intent: "近看原图可辨认的材质与表面纹理", template: "detail-macro", role: "DETAIL", ratio: "4:3", source: "MACRO" },
  { id: "detail-1", label: "细节说明", intent: "呈现已标注的可见部位", template: "detail-macro", role: "TRUST", ratio: "4:3", source: "DETAIL_1" },
  { id: "detail-2", label: "细节说明二", intent: "呈现另一个独立、有图证的商品细节", template: "detail-macro", role: "VARIANT", ratio: "4:3", source: "DETAIL_2" },
  { id: "structure", label: "结构标注与购买判断", intent: "显示已标注的结构，与购买相关的短标签指向其可见部位", template: "infographic", role: "CTA", ratio: "3:4", source: "STRUCTURE" },
  { id: "selfie", label: "买家自拍风", intent: "手持自拍视角、近景和自然生活光，保留商品可读性", template: "ugc-style", role: "SCENE", ratio: "3:4", model: true, content: true },
  { id: "buyer-hashtag", label: "话题标签买家秀拼贴", intent: "将同一位成年模特上身展示商品的多张自然手机照片拼成卡片墙，周围以弹幕式 #话题标签点缀；标签只提炼项目已核验的商品特点，不伪造顾客评价、销量或热度", template: "social-media", role: "SCENE", ratio: "3:4", model: true, content: true },
  { id: "buyer-detail", label: "买家秀卖点与细节", intent: "制作上下分区的纵向详情图：上半部为成年模特穿着商品的上身姿势照片，内衣品类采用成熟、时尚、克制的性感姿势，并配相框式有吸引力的简洁商品文案；下半部为商品局部细节图与文字说明框，所有文案仅使用项目已核验的信息，不伪造评价或功效", template: "infographic", role: "TRUST", ratio: "3:4", model: true, content: true },
  { id: "face-obscured", label: "眼罩或手机遮脸风", intent: "用眼罩或手机自然遮住面部，保持商品和上身效果清晰可见的自拍构图", template: "ugc-style", role: "SCENE", ratio: "3:4", model: true, content: true },
  { id: "phone", label: "手机摄影风上身", intent: "由他人手机拍摄的中远景和自然光，展示真实生活比例", template: "social-media", role: "SCENE", ratio: "3:4", model: true, content: true },
  { id: "cover", label: "杂志封面风", intent: "编辑构图和有方向的光线，保留编辑留白", template: "magazine-editorial", role: "HERO", ratio: "3:4", model: true, content: true },
  { id: "lifestyle", label: "使用场景", intent: "用类目适配的环境说明商品的可见使用方式", template: "lifestyle-scene", role: "SCENE", ratio: "4:3" },
];

/** 工作台固定分镜范围；系列图可以继续使用其它镜头定义。 */
export const TEXT_CREATIVE_SHOT_ID = "text-creative";
const TEXT_CREATIVE_SHOT: SeriesShotDefinition = {
  id: TEXT_CREATIVE_SHOT_ID,
  label: "文字创意内容",
  intent: "一张纵向两屏图文详情。第一屏展示上身或使用效果与三行文案，第二屏用材质特写、短标题和底部卖点卡说明商品细节。",
  template: "infographic",
  role: "DETAIL",
  ratio: "9:16",
};

const FIXED_STORYBOARD_SHOT_ID_SET = new Set([
  "half", "front", "back", "full", "macro", "detail-1", "structure", "selfie",
  "buyer-hashtag", "buyer-detail", "face-obscured", "phone", "cover",
]);
export const FIXED_STORYBOARD_SHOTS: readonly SeriesShotDefinition[] = [
  ...SERIES_SHOTS.filter((shot) => FIXED_STORYBOARD_SHOT_ID_SET.has(shot.id)),
  TEXT_CREATIVE_SHOT,
];

export const MAX_FIXED_STORYBOARD_SHOTS = FIXED_STORYBOARD_SHOTS.length;

const FIXED_SHOT_ASSET_TYPE_PREFIX = "fixed-shot/";

/** 普通工作台的固定分镜使用独立 assetType，避免同模板下不同固定镜头互相合并。 */
export function fixedShotAssetType(shotId: string): string {
  return `${FIXED_SHOT_ASSET_TYPE_PREFIX}${shotId}`;
}

export function fixedShotFromAssetType(assetType: string): SeriesShotDefinition | undefined {
  if (!assetType.startsWith(FIXED_SHOT_ASSET_TYPE_PREFIX)) return undefined;
  const shotId = assetType.slice(FIXED_SHOT_ASSET_TYPE_PREFIX.length);
  if (shotId === TEXT_CREATIVE_SHOT_ID) return TEXT_CREATIVE_SHOT;
  return SERIES_SHOTS.find((shot) => shot.id === shotId);
}

export function defaultSeriesShotIds(family: ReferenceSeriesInput["family"]): string[] {
  const general = ["front", "back", "lifestyle", "macro", "detail-1", "detail-2", "structure", "cover"];
  return family === "APPAREL"
    ? ["half", "front", "back", "full", "macro", "detail-1", "detail-2", "structure", "selfie", "face-obscured", "phone", "cover", "lifestyle"]
    : general;
}

/** 声明的能力优先；未知的兼容渠道保守使用单图。 */
export function seriesImageInputLimit(model: { id: string; imageApiKind?: string | null; maxInputImages?: number }): number {
  if (model.imageApiKind !== "gemini" && model.imageApiKind !== "openai_images") return 0;
  const declaredLimit = imageModelInputLimit(model);
  if (declaredLimit !== undefined) return declaredLimit;
  if (/^dall-e-3(?:$|[-_])/i.test(model.id)) return 0;
  if (model.imageApiKind === "gemini" || /^gpt-image(?:$|[-_])/i.test(model.id)) return 6;
  return 1;
}
