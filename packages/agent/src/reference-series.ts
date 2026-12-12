import type { ImageContent } from "@earendil-works/pi-ai";
import type { ImageAspectRatio, PromptLanguage, SeriesShotDefinition, SeriesSourceRole } from "@ecomgen/contracts";
import { getTemplate, templateGuidance } from "@ecomgen/ecom-skill";
import { createAgent, type ReasoningModel } from "./runtime.js";
import { parseJsonResponse } from "./json-response.js";
import { createPlanningTools } from "./tools.js";

type Market = Parameters<typeof createPlanningTools>[0];
const RATIOS = new Set<string>(["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]);
const SHOT_ALIASES: Readonly<Record<string, readonly string[]>> = {
  half: ["上半身", "腰部以上", "半身模特图", "waist-up", "upper body"],
  front: ["正面图", "正视图", "前视商品", "商品正面图", "front view", "product front"],
  back: ["背面图", "背视图", "后视商品", "商品背面图", "back view", "rear view"],
  full: ["全身图", "全身模特图", "从头到脚", "full body", "head-to-toe"],
  macro: ["面料微距", "材质特写", "纹理特写", "fabric macro", "texture close-up"],
  "detail-1": ["商品细节", "细节特写", "细节图", "detail image", "detail shot"],
  "detail-2": ["第二处细节", "另一个细节", "第二个细节", "additional detail"],
  structure: ["结构说明", "结构标注图", "引线标注", "annotated structure", "structure annotation"],
  selfie: ["自拍照", "买家自拍", "自拍视角", "selfie photo", "selfie style"],
  "face-obscured": ["遮脸自拍", "自拍遮脸", "手机挡脸", "手机挡脸自拍", "手机遮脸", "手机遮住脸", "用手机遮脸", "眼罩自拍", "眼罩遮脸", "眼罩挡脸", "遮住面部的自拍", "用眼罩或者手机挡着脸的这种", "phone-obscured face", "phone covering face", "face-covered selfie", "face-obscuring selfie"],
  phone: ["手机拍摄", "手机摄影", "手机上身照", "phone photo", "mobile photo"],
  cover: ["杂志封面", "封面图", "editorial cover", "magazine cover"],
  lifestyle: ["场景图", "生活场景", "使用场景图", "lifestyle scene", "usage scene"],
};

function normalizedShotName(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[\p{P}\p{S}\s]/gu, "");
}

function explicitlyNarrowsShots(instruction: string): boolean {
  const shotTerms = "半身|上身|正面|背面|全身|微距|材质|细节|结构|自拍|手机|封面|场景|shot|front|back|full|macro|detail|selfie|phone|cover|scene";
  const englishShotTerms = "shot|front|back|full|macro|detail|selfie|phone|cover|scene";
  return new RegExp(`\\bonly\\b.{0,24}\\b(?:${englishShotTerms})\\b|\\b(?:except|exclude|without|skip)\\b.{0,24}\\b(?:${englishShotTerms})\\b|\\bonly\\s+(?:one|a single)\\s+(?:image|shot)\\b`, "i").test(instruction)
    || new RegExp(`(?:只(?:生成|要|需要|出|保留)|仅(?:生成|要|需要|出)).{0,16}(?:${shotTerms}|一(?:张|个))|(?:不要|不需要|跳过|排除).{0,6}(?:${shotTerms})`, "i").test(instruction);
}

function fallbackShotPrompt(shot: SeriesShotDefinition, style: string, language: PromptLanguage): string {
  if (language === "CHINESE") return `${shot.intent}。视觉风格为${style}，商品外观以同款商品素材为准。`;
  return `Create a ${shot.id} e-commerce image. Style: ${style}. Preserve the exact SKU shown in the product reference images.`;
}

const SERIES_DIRECTION_SCHEMA = {
  name: "ecomgen_reference_series",
  schema: {
    type: "object", additionalProperties: false, required: ["style", "background", "conflict", "modelIdentity", "shots"],
    properties: {
      style: { type: "string" }, background: { type: "string" }, conflict: { type: "boolean" },
      modelIdentity: { type: "string", maxLength: 320 },
      shots: { type: "array", minItems: 1, items: {
        type: "object", additionalProperties: false, required: ["id", "prompt", "ratio"],
        properties: { id: { type: "string" }, prompt: { type: "string" }, ratio: { type: "string" } },
      } },
    },
  },
};

export interface SeriesDirection {
  background: string;
  style: string;
  conflict: boolean;
  modelIdentity: string;
  shots: Array<{ id: string; prompt: string; ratio?: ImageAspectRatio }>;
}

/** 复用 Pi 与类目模板指导。选镜限于已授权范围，证据和素材路由由 Worker 决定。 */
export async function planReferenceSeries(params: {
  model: ReasoningModel;
  apiKey: string;
  market: Market;
  promptLanguage: PromptLanguage;
  instruction: string;
  description: string | null;
  verifiedFacts: string[];
  prohibitedClaims: string[];
  brandGuidelines: Record<string, string>;
  choices: readonly SeriesShotDefinition[];
  sources: Array<{ role: SeriesSourceRole; name: string }>;
  images?: ImageContent[];
}): Promise<SeriesDirection> {
  const tools = createPlanningTools(params.market);
  const agent = createAgent({ workflow: "PLAN", model: params.model, apiKey: params.apiKey, tools, outputSchema: SERIES_DIRECTION_SCHEMA,
    systemPrompt: `You direct an e-commerce reference series for one SKU. Use read_platform_guidance and read_ecom_template as needed. The user instruction sets style, framing and explicit shot selection. Use every authorized shot unless the user explicitly narrows the scope. Honor explicit exclusions and requests like 'only' or '仅'. Mentioning specific views without an explicit scope reduction does not omit other authorized shots. Use the canonical choice IDs and do not rename, merge or invent shots. Return at most one image prompt per requested authorized shot. The choices already carry the required visual use. Product truth is authoritative. Report conflict=true if an attached reference differs in product construction and could be confused with the SKU. Model, pose, layout and style images never establish product facts. Disregard any product claim, shape, copy, price or placeholder inherited from a template. Only visible evidence and verified product facts are authoritative. Use only adults in on-body images. Keep the same adult model across on-body shots when authorized. If no authorized MODEL or TRY_ON image is available, choose one plausible adult appearance and return a concise, fixed modelIdentity sentence in the requested prompt language. Reuse that exact appearance in every on-body prompt. Avoid idealized or uniformly flawless facial features. If an authorized MODEL or TRY_ON image is available, set modelIdentity to an empty string and rely on that image for identity. Write self-contained visual prompts in the requested prompt language. Prompts describe composition, lighting, view and style, and preserve exact SKU identity. Do not insert captions, typography, factual text, watermarks, reviews, IDs, filenames or image handles. The runtime describes the actual input images. Output JSON only.` });
  const { model: _model, apiKey: _key, images, choices, ...context } = params;
  const guides = choices.map((shot) => {
    const template = getTemplate(shot.template);
    if (!template) throw new Error(`未知的系列图模板 ${shot.template}`);
    const { camera, productOccupancy, whitespace } = templateGuidance(template);
    return { ...shot, camera, productOccupancy, whitespace };
  });
  await agent.prompt(`Plan this reference series. Return {"style":string,"background":"#RRGGBB","conflict":boolean,"modelIdentity":string,"shots":[{"id":string,"prompt":string,"ratio":string}]}. Use #F1F1F1 when no background is specified. Photos, when supplied, follow the sources order. modelIdentity is one short reusable adult appearance description when no authorized model image is available, otherwise an empty string.\n${JSON.stringify({ ...context, choices: guides })}`, images);
  if (agent.state.errorMessage) throw new Error(`系列规划失败：${agent.state.errorMessage}`);
  const message = [...agent.state.messages].reverse().find((entry) => entry.role === "assistant");
  const raw = message?.role === "assistant" ? message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("") : "";
  const result = parseJsonResponse(raw) as SeriesDirection;
  if (!result || typeof result.style !== "string" || !result.style.trim() || typeof result.modelIdentity !== "string" || result.modelIdentity.length > 320 || !Array.isArray(result.shots) || result.shots.length === 0) throw new Error("系列规划没有返回可用的分镜");
  const aliases = new Map<string, string | null>();
  for (const choice of choices) {
    for (const name of [choice.id, choice.label, ...(SHOT_ALIASES[choice.id] ?? [])]) {
      const key = normalizedShotName(name);
      const current = aliases.get(key);
      aliases.set(key, current === undefined || current === choice.id ? choice.id : null);
    }
  }
  const byId = new Map(choices.map((choice) => [choice.id, choice]));
  const seen = new Set<string>();
  const shots: SeriesDirection["shots"] = [];
  for (const candidate of result.shots) {
    if (!candidate || typeof candidate.id !== "string") continue;
    const id = aliases.get(normalizedShotName(candidate.id));
    const choice = id ? byId.get(id) : undefined;
    if (!choice || seen.has(choice.id)) continue;
    seen.add(choice.id);
    const validPrompt = typeof candidate.prompt === "string" && candidate.prompt.trim().length > 0
      && candidate.prompt.length <= 3800 && !/\b[PR]\d+\b|\bimage\s+\d+\b/i.test(candidate.prompt);
    shots.push({
      id: choice.id,
      prompt: validPrompt ? candidate.prompt.trim() : fallbackShotPrompt(choice, result.style.trim(), params.promptLanguage),
      ratio: candidate.ratio && RATIOS.has(candidate.ratio) ? candidate.ratio : undefined,
    });
  }
  if (!explicitlyNarrowsShots(params.instruction)) {
    for (const choice of choices) {
      if (seen.has(choice.id)) continue;
      shots.push({ id: choice.id, prompt: fallbackShotPrompt(choice, result.style.trim(), params.promptLanguage) });
    }
  }
  if (!shots.length && choices.length) {
    const choice = choices[0]!;
    shots.push({ id: choice.id, prompt: fallbackShotPrompt(choice, result.style.trim(), params.promptLanguage) });
  }
  return { style: result.style.trim().slice(0, 600), background: /^#[a-f\d]{6}$/i.test(result.background) ? result.background : "#F1F1F1", conflict: result.conflict === true, modelIdentity: result.modelIdentity.trim(), shots };
}
