import { MARKET_GUIDANCE, type PlatformTarget, type PromptLanguage, type TargetMarket } from "@ecomgen/contracts";
import { resolveProductFamily } from "@ecomgen/ecom-skill";

export interface MarketGuidanceContext {
  platformTargets: readonly PlatformTarget[];
  targetMarket: TargetMarket | null;
  copyLanguage: string | null;
  /** 分镜最终生图提示词的书写语种；规划工具上下文可选，缺省视为未指定。 */
  promptLanguage?: PromptLanguage;
  productCategory?: string | null;
}

interface PlatformPlaybook {
  name: string;
  trafficJob: "SEARCH_THUMBNAIL" | "FEED_CARD" | "COLLECTION_GRID";
  hero: { background: string; occupancy: string; textBudget: "none" | "none-or-tiny"; contrast: "high" | "medium" };
  support: string;
  feedAsset: string | null;
  forbidden: string[];
}

/** 只返回当前选中平台的短规则，避免把所有平台全文塞进 system prompt。 */
const PLATFORM_PLAYBOOKS: Record<PlatformTarget, PlatformPlaybook> = {
  TAOBAO: {
    name: "淘宝/天猫",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "干净浅底或纯色，缩略图里立刻能认出商品", occupancy: "70-85%", textBudget: "none-or-tiny", contrast: "high" },
    support: "后续帧各自只讲一个卖点、材质或简洁场景，不要每张都做成促销海报。",
    feedAsset: "AI 规划且张数足够时，加一张无字纯白底 #FFFFFF 商品图供推荐抓取；手动选择不得擅自加张。",
    forbidden: ["极限词", "大面积促销字", "未核验价格", "假认证", "Logo"]
  },
  JD: {
    name: "京东",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "纯白 #FFFFFF，商品居中，不要拼接", occupancy: "约 80%", textBudget: "none", contrast: "high" },
    support: "辅图偏规格、材质和工艺，再给场景；少促销感，多可核对细节。",
    feedAsset: null,
    forbidden: ["诱导点击", "拼接主图", "未核验价格", "假认证", "Logo"]
  },
  PDD: {
    name: "拼多多",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "高对比纯色或干净浅底，主体巨大", occupancy: "≥70%，宁大勿小", textBudget: "none-or-tiny", contrast: "high" },
    support: "画面极简，一眼看懂商品；场景从简，不要杂志风大留白。",
    feedAsset: "AI 规划且张数足够时，可加一张无字白底；手动选择不得擅自加张。",
    forbidden: ["极限词", "杂乱装饰", "未核验价格", "假认证", "Logo"]
  },
  DOUYIN: {
    name: "抖音",
    trafficJob: "FEED_CARD",
    hero: { background: "生活场景优先于纯白底，中心主体、色块对比强", occupancy: "中心清晰可扫，不要把主体缩在一角", textBudget: "none-or-tiny", contrast: "high" },
    support: "按商品卡/信息流来构图；真实使用感优先于设计海报；人物或场景服从品类需要。",
    feedAsset: null,
    forbidden: ["二维码", "他平台标识", "大面积牛皮癣", "未核验价格", "Logo"]
  },
  AMAZON: {
    name: "亚马逊",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "纯白 #FFFFFF", occupancy: "≥85%", textBudget: "none", contrast: "high" },
    support: "主图禁止任何文字、徽章、边框和无关道具；卖点字、对比和场景只放辅图，且只用已核验事实。",
    feedAsset: null,
    forbidden: ["主图文字", "主图 Logo", "水印", "边框", "未包含的配件", "未核验认证"]
  },
  SHOPIFY: {
    name: "独立站",
    trafficJob: "COLLECTION_GRID",
    hero: { background: "干净统一的白底或品牌底，集合页缩略图可识别", occupancy: "主体清晰，允许克制留白", textBudget: "none-or-tiny", contrast: "medium" },
    support: "第 2 张起才是生活场景、细节和尺度；全套背景和裁切保持一致。",
    feedAsset: null,
    forbidden: ["促销牛皮癣", "未核验价格", "假认证", "每张都换风格"]
  },
  ALIEXPRESS: {
    name: "速卖通",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "白底或干净浅底，突出商品轮廓", occupancy: "商品居中完整，缩略图可辨认款式", textBudget: "none", contrast: "high" },
    support: "辅图用大幅商品、局部放大窗和简短标注讲清可见卖点。按需搭配使用示意、细节、尺度和可选款式排列。每张聚焦一个问题，文案用目标语种，避免把不同款式表现成整套随附。",
    feedAsset: null,
    forbidden: ["水印", "促销贴纸", "未包含的配件", "未核验规格"]
  },
  TIKTOK_SHOP: {
    name: "TikTok Shop",
    trafficJob: "FEED_CARD",
    hero: { background: "纯净浅底，商品与背景分离", occupancy: "主体居中，手机商品卡上能看清关键特征", textBudget: "none", contrast: "high" },
    support: "辅图优先展示真实使用动作和关键细节，让用户快速看懂商品用途。",
    feedAsset: null,
    forbidden: ["视频界面元素", "二维码", "促销贴纸", "夸大效果"]
  },
  SHOPEE: {
    name: "Shopee",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "干净纯色，轮廓鲜明", occupancy: "主体占画面大部，四周保留裁切余量", textBudget: "none-or-tiny", contrast: "high" },
    support: "面向手机端浏览，辅图逐张说明款式、尺寸或使用场景，减少密集小字。",
    feedAsset: null,
    forbidden: ["虚假折扣", "平台活动标识", "联系方式", "未核验价格"]
  },
  OZON: {
    name: "OZON",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "简洁中性底色，避免杂物遮挡", occupancy: "完整展示外形，关键部位清晰可见", textBudget: "none", contrast: "high" },
    support: "辅图用特写和示意图展示结构、材质、尺寸与包装清单，仅标注已核验信息。",
    feedAsset: null,
    forbidden: ["联系方式", "外部链接", "未核验认证", "未核验规格"]
  },
  TEMU: {
    name: "Temu",
    trafficJob: "SEARCH_THUMBNAIL",
    hero: { background: "白底或简洁浅底，突出实际售卖商品", occupancy: "主体大而完整，缩略图能看清商品数量", textBudget: "none", contrast: "high" },
    support: "辅图直观展示尺度、用途和套装内容，避免把场景道具误解为赠品。",
    feedAsset: null,
    forbidden: ["价格标签", "虚假折扣", "未包含的赠品", "夸大数量"]
  }
};

/** 看图推理时只对照各平台的辅图策略，主图限制仍由当前目标平台决定。 */
export function listingSceneExamples(targets: readonly PlatformTarget[]) {
  const platforms = new Set<PlatformTarget>([...targets, "TAOBAO", "JD", "AMAZON", "DOUYIN", "SHOPIFY"]);
  return Array.from(platforms, (id) => ({ platform: PLATFORM_PLAYBOOKS[id].name, support: PLATFORM_PLAYBOOKS[id].support }));
}

/** 只注入当前平台与品类，供 Pi 改写成自然语言；市场不决定场景。 */
export function readPlatformGuidance(context: MarketGuidanceContext) {
  const market = context.targetMarket ? MARKET_GUIDANCE[context.targetMarket] : null;
  const family = resolveProductFamily(context.productCategory);
  const unknown = context.platformTargets.find((target) => !(target in PLATFORM_PLAYBOOKS));
  if (unknown) throw new Error(`Unknown platform target: ${unknown}`);
  return {
    targets: context.platformTargets.map((target) => ({ target, ...PLATFORM_PLAYBOOKS[target] })),
    market: market ? { id: context.targetMarket, name: market.name } : null,
    effectiveCopyLanguage: context.copyLanguage ?? market?.defaultCopyLanguage ?? null,
    copyLanguageSource: context.copyLanguage ? "explicit" : market ? "market-default" : "none",
    promptLanguage: context.promptLanguage ?? null,
    product: {
      category: context.productCategory ?? null,
      family
    }
  };
}
