import type { StoryboardShotRole } from "./enums.js";

export const DRESS_FORM_RECIPE_ID = "dress-form-multi-view";
export const DRESS_FORM_RECIPE_VERSION = 6;

export const DRESS_FORM_COLOR_MATCH_VIEW = "accessories-color-match";
const COLOR_MATCH_LABEL = "同色道具搭配";
export const DRESS_FORM_COLOR_MATCH_PROPS = [
  { id: "cross-buckle", label: "十字扣" },
  { id: "feather-wand", label: "羽毛棒" },
  { id: "mouth-ring", label: "口环" },
] as const;
export type DressFormColorMatchProp = typeof DRESS_FORM_COLOR_MATCH_PROPS[number];
export const DEFAULT_DRESS_FORM_COLOR_MATCH_PROP = DRESS_FORM_COLOR_MATCH_PROPS[0];

export function dressFormColorMatchProp(value: unknown): DressFormColorMatchProp | undefined {
  return DRESS_FORM_COLOR_MATCH_PROPS.find(({ id }) => id === value);
}

/** 为已有分镜替换第 4 版的自动名称，保留用户手动命名。 */
export function updateDressFormColorMatchTitle(title: string): string {
  return title === "人台 · 同色道具与陈列鞭" ? `人台 · ${COLOR_MATCH_LABEL}` : title;
}

const shots = [
  { view: "front", label: "正面", role: "HERO", required: true },
  { view: "left", label: "左侧面", role: "VARIANT", required: true },
  { view: "right", label: "右侧面", role: "VARIANT", required: true },
  { view: "back", label: "背面", role: "VARIANT", required: true },
  { view: "front-left-45", label: "左前 45°", role: "VARIANT", required: false },
  { view: "front-right-45", label: "右前 45°", role: "VARIANT", required: false },
  { view: "front-three-quarter", label: "前斜 45°", role: "VARIANT", required: false },
  { view: "back-three-quarter", label: "后斜 45°", role: "VARIANT", required: false },
  { view: "detail", label: "服装细节", role: "DETAIL", required: false },
  { view: "back-left-45", label: "左后 45°", role: "VARIANT", required: false },
  { view: "back-right-45", label: "右后 45°", role: "VARIANT", required: false },
  { view: "detail-upper", label: "上部结构", role: "DETAIL", required: false },
  { view: "detail-fabric", label: "面料近景", role: "DETAIL", required: false },
  { view: "detail-hem", label: "下缘工艺", role: "DETAIL", required: false },
  { view: "accessories", label: "道具搭配", role: "SCENE", required: false },
  { view: "accessories-collar", label: "项圈与铃铛", role: "SCENE", required: false },
  { view: "accessories-candle", label: "烛光搭配", role: "SCENE", required: false },
  { view: "accessories-leg-ring", label: "人台腿环", role: "SCENE", required: false },
  { view: DRESS_FORM_COLOR_MATCH_VIEW, label: COLOR_MATCH_LABEL, role: "SCENE", required: false },
] as const satisfies readonly { view: string; label: string; role: StoryboardShotRole; required: boolean }[];

/** assetType 存入分镜和出图快照，供重做和图库识别，独立于可编辑的分镜提示。 */
export const DRESS_FORM_SHOTS = shots.map((shot) => ({ ...shot, assetType: `dress-form/${shot.view}` }));
export const MIN_DRESS_FORM_SHOTS = DRESS_FORM_SHOTS.filter((shot) => shot.required).length;
/** 上限增加时按此顺序追加两侧 45°，已保存的未指定侧前斜镜头仍可读取。 */
export const DRESS_FORM_STANDARD_SHOTS = DRESS_FORM_SHOTS.filter((shot) =>
  shot.required || shot.view === "front-left-45" || shot.view === "front-right-45");
export const MIN_DRESS_FORM_ACCESSORY_LIMIT = DRESS_FORM_STANDARD_SHOTS.length + 1;
export const MIN_DRESS_FORM_EXTENDED_LIMIT = 9;
/** 显式开启成人道具时，从第九镜起按顺序截取。 */
export const DRESS_FORM_ADULT_PROP_SHOTS = DRESS_FORM_SHOTS.filter((shot) => shot.view.startsWith("accessories-"));
export const DRESS_FORM_ASPECT_RATIO = "2:3";
export type DressFormShot = typeof DRESS_FORM_SHOTS[number];

export function dressFormShotFromAssetType(assetType: string): DressFormShot | undefined {
  return DRESS_FORM_SHOTS.find((shot) => shot.assetType === assetType);
}
