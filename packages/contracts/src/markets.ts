import type { TargetMarket } from "./enums.js";

/** 工作台和规划器共用的市场名称、默认文案语种。提示词语种由项目单独设置。 */
export const MARKET_GUIDANCE = {
  CHINA_MAINLAND: { name: "中国大陆", defaultCopyLanguage: "zh-Hans" },
  HONG_KONG: { name: "香港", defaultCopyLanguage: "zh-Hant" },
  MACAU: { name: "澳门", defaultCopyLanguage: "zh-Hant" },
  TAIWAN: { name: "台湾", defaultCopyLanguage: "zh-Hant" },
  UNITED_STATES: { name: "美国", defaultCopyLanguage: "en-US" },
  UNITED_KINGDOM: { name: "英国", defaultCopyLanguage: "en-GB" },
  GERMANY: { name: "德国", defaultCopyLanguage: "de-DE" },
  FRANCE: { name: "法国", defaultCopyLanguage: "fr-FR" },
  ITALY: { name: "意大利", defaultCopyLanguage: "it-IT" },
  SPAIN: { name: "西班牙", defaultCopyLanguage: "es-ES" },
  JAPAN: { name: "日本", defaultCopyLanguage: "ja-JP" },
  SOUTH_KOREA: { name: "韩国", defaultCopyLanguage: "ko-KR" },
  RUSSIA: { name: "俄罗斯", defaultCopyLanguage: "ru-RU" },
  PHILIPPINES: { name: "菲律宾", defaultCopyLanguage: "en-PH" },
  BRAZIL: { name: "巴西", defaultCopyLanguage: "pt-BR" },
  MEXICO: { name: "墨西哥", defaultCopyLanguage: "es-MX" }
} as const satisfies Record<TargetMarket, { name: string; defaultCopyLanguage: string }>;
