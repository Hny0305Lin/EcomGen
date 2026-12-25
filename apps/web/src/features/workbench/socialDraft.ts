import { isSeriesTruth, type ReferenceSeriesInput, type SeriesSourceRole, type SocialCard } from "@ecomgen/contracts";
import type { Asset, AssetRole, ProjectDetail } from "../../api/adapters/projectDetail";

export type SocialCopy = { title: string; body: string; tags: string[] };
export type SocialPreferences = {
  image: "GENERAL" | "APPAREL" | NonNullable<SocialCard["photoDirection"]>;
  style: "CLASSIC" | NonNullable<SocialCard["coverStyle"]>;
  coverTitle: string;
  shortTitle: boolean;
  outfitTags: boolean;
  focus: string;
};
export type CopyField = "title" | "body" | "tags";
export const defaultOutline = ["cover", "full", "half", "phone", "lifestyle"];
export const socialShots = [...defaultOutline, "front", "back", "macro", "selfie", "face-obscured"];

/** 区分项目素材大类和小红书细分用途。 */
export function projectRole(role: SeriesSourceRole): AssetRole {
  return isSeriesTruth(role) ? "PRODUCT_TRUTH" : role === "LAYOUT" ? "LAYOUT_REFERENCE" : "STYLE_REFERENCE";
}

/** 其它工作台可能已经改过素材用途，失配时以服务端角色为准。 */
export function socialSources(assets: Asset[], roles: Record<string, SeriesSourceRole>): ReferenceSeriesInput["sources"] {
  return assets.filter(asset => asset.mimeType.startsWith("image/") && asset.purpose !== "SKU" && asset.role !== "PACKAGING").map(asset => {
    const saved = roles[asset.id];
    const role = saved && projectRole(saved) === asset.role ? saved : asset.role === "PRODUCT_TRUTH" ? "PRODUCT" : asset.role === "LAYOUT_REFERENCE" ? "LAYOUT" : "STYLE";
    return { assetId: asset.id, role };
  });
}

/** 案例明确选择后才使用示例文案。普通项目只带入本项目文本。 */
export function socialDefaults(detail: ProjectDetail, wardrobe: boolean) {
  const name = detail.name.trim() || "今日分享";
  const short = Array.from(name).slice(0, 12).join("");
  const apparel = wardrobe || /服装|服饰|女装|男装|内衣|外套|裤|裙|穿搭|上衣|衬衫|针织|APPAREL/i.test(detail.category ?? "");
  const prefs: SocialPreferences = {
    image: wardrobe ? "MIRROR" : apparel ? "APPAREL" : "GENERAL",
    style: wardrobe ? "PHOTO" : "CLASSIC",
    coverTitle: wardrobe ? "镜前穿搭日记" : short,
    shortTitle: wardrobe, outfitTags: wardrobe, focus: "",
  };
  const instruction = wardrobe
    ? "镜前穿搭案例演示。保持同一位成年模特和同一套搭配，镜前全身、上身和生活场景各有侧重。浅色和秋冬仅作参考，以实际商品图为准。"
    : `围绕「${name}」制作原创图文。${detail.productDescription?.trim() ?? ""} 每页只表达一个要点。保留同款商品的颜色、轮廓和可见结构。`;
  const copy: SocialCopy = wardrobe ? {
    title: "镜子里这套，好喜欢～", body: "先看整套搭配，再看近一点的细节。\n\nAI 示意 · 案例演示，请替换为本人商品和文案。", tags: ["镜前穿搭", "日常穿搭", "穿搭灵感"],
  } : {
    title: `${short}｜今日分享`, body: [detail.productDescription?.trim(), "AI 示意"].filter(Boolean).join("\n\n"),
    tags: apparel ? ["穿搭分享", "搭配灵感", "日常穿搭"] : ["日常分享", "好物分享", "生活灵感"],
  };
  return { prefs, instruction, copy };
}

/** 草稿和模型回复都须符合可编辑的本地数据形状。 */
export function parseCopy(text: string | null): SocialCopy | undefined {
  if (!text) return;
  try {
    const value = JSON.parse(text) as SocialCopy;
    if (typeof value?.title === "string" && typeof value.body === "string" && Array.isArray(value.tags) && value.tags.every(tag => typeof tag === "string")) return value;
  } catch { return; }
}

/** 在合并和导出时去除重复井号、空白与大小写重复项。 */
export function uniqueTags(tags: string[]): string[] {
  const seen = new Set<string>();
  return tags.map(tag => tag.trim().replace(/^[#＃\s]+/, "").trim()).filter(tag => {
    const key = tag.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 候选只使用通用穿搭话题和用户确认的单品词，避免凭空添加季节或材质。 */
export function outfitIdeas(prefs: SocialPreferences) {
  const focus = prefs.focus.replace(/[#＃\s]/g, "");
  const phrase = focus || "这套";
  return {
    titles: [`${phrase}，越看越喜欢！！`, `今天就穿${phrase}～`, `${phrase}这样搭，好看吗？`],
    tags: uniqueTags([focus, focus && `${focus}穿搭`, "日常穿搭", "今日穿搭", "搭配灵感", "OOTD", "穿搭记录"]),
  };
}

/** 只将相应参考发给本次任务，标题和话题策略不参与出图。 */
export function writingBrief(prefs: SocialPreferences, field: CopyField | "all"): string {
  const title = prefs.shortTitle && (field === "title" || field === "all");
  const tags = prefs.outfitTags && (field === "tags" || field === "all");
  return [
    title && "标题方向：4–12 字口语短句，可参考穿搭账号常见的单品或配色开头、轻感叹或提问节奏。仅借鉴语言节奏，不照抄账号原句。只写一个已核实的单品、颜色或可见细节，少用符号，不套营销标题。",
    tags && "标签方向：从已核实的单品、颜色、搭配场景、通用穿搭话题中选 3–8 个互不重复的词，不带井号，不臆测季节、面料或身材效果。参考图只供提炼话题类别，不复制账号标签组合。",
    (title || tags) && prefs.focus.trim() && `优先考虑用户填写的关键词「${prefs.focus.trim()}」，仍需核对商品事实。`,
    "仅依据商品真值和已核实事实，禁止抄写参考文案或虚构亲历。合成画面在正文标明 AI 示意。",
  ].filter(Boolean).join("\n");
}

/** 图片说明同时供规划和单页帮写使用。 */
export function imageBrief(prefs: SocialPreferences, shotId?: string): string {
  const withModel = !shotId || ["cover", "full", "half"].includes(shotId);
  const cover = !shotId || shotId === "cover";
  return [
    "3:4 竖版，保留商品原色与已见结构，不添加图中文字。",
    prefs.image === "GENERAL" && "静物展示，不使用模特。",
    prefs.image !== "GENERAL" && withModel && "上身照使用同一位着装完整的成年模特，同一款服装。",
    prefs.image === "MIRROR" && withModel && "封面和正面上身照采用衣柜前镜前构图，手机遮脸，衣物清晰，全身照保留头顶和鞋尖空间。",
    prefs.image === "DAILY" && withModel && "封面和上身照用窗边自然光随拍，放松站姿。",
    cover && ({ WARM: "仅封面使用暖棕电影感背景光。", NEON: "仅封面背景点缀玫红霓虹，正面中性光。", HAND: "仅封面采用米纸色背景和柔光。", PHOTO: "照片优先，主体清晰。", CLASSIC: "" })[prefs.style],
  ].filter(Boolean).join(" ");
}
