import type { ImageContent } from "@earendil-works/pi-ai";
import type { ImageAspectRatio, PromptLanguage, SeriesShotDefinition, SeriesSourceRole } from "@ecomgen/contracts";
import { getTemplate, templateGuidance } from "@ecomgen/ecom-skill";
import { createAgent, type ReasoningModel } from "./runtime.js";
import { parseJsonResponse } from "./json-response.js";
import { createPlanningTools } from "./tools.js";

type Market = Parameters<typeof createPlanningTools>[0];
const RATIOS = new Set<string>(["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]);

const SERIES_DIRECTION_SCHEMA = {
  name: "ecomgen_reference_series",
  schema: {
    type: "object", additionalProperties: false, required: ["style", "background", "conflict", "shots"],
    properties: {
      style: { type: "string" }, background: { type: "string" }, conflict: { type: "boolean" },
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
    systemPrompt: `You direct an e-commerce reference series for one SKU. Use read_platform_guidance and read_ecom_template as needed. The user instruction sets style, framing and explicit shot selection. Use every authorized shot unless the user explicitly narrows the scope. Honor explicit exclusions and requests like 'only' or '仅'. Mentioning specific views without an explicit scope reduction does not omit other authorized shots. Return at most one image prompt per requested authorized shot. The choices already carry the required visual use. Product truth is authoritative. Report conflict=true if an attached reference differs in product construction and could be confused with the SKU. Model, pose, layout and style images never establish product facts. Disregard any product claim, shape, copy, price or placeholder inherited from a template. Only visible evidence and verified product facts are authoritative. Use only adults in on-body images. Keep the same adult model across on-body shots when authorized. Write self-contained visual prompts in the requested prompt language. Prompts describe composition, lighting, view and style, and preserve exact SKU identity. Do not insert captions, typography, factual text, watermarks, reviews, IDs, filenames or image handles. The runtime describes the actual input images. Output JSON only.` });
  const { model: _model, apiKey: _key, images, choices, ...context } = params;
  const guides = choices.map((shot) => {
    const template = getTemplate(shot.template);
    if (!template) throw new Error(`未知的系列图模板 ${shot.template}`);
    const { camera, productOccupancy, whitespace } = templateGuidance(template);
    return { ...shot, camera, productOccupancy, whitespace };
  });
  await agent.prompt(`Plan this reference series. Return {"style":string,"background":"#RRGGBB","conflict":boolean,"shots":[{"id":string,"prompt":string,"ratio":string}]}. Use #F1F1F1 when no background is specified. Photos, when supplied, follow the sources order.\n${JSON.stringify({ ...context, choices: guides })}`, images);
  if (agent.state.errorMessage) throw new Error(`系列规划失败：${agent.state.errorMessage}`);
  const message = [...agent.state.messages].reverse().find((entry) => entry.role === "assistant");
  const raw = message?.role === "assistant" ? message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("") : "";
  const result = parseJsonResponse(raw) as SeriesDirection;
  if (!result || typeof result.style !== "string" || !result.style.trim() || !Array.isArray(result.shots) || result.shots.length === 0) throw new Error("系列规划没有返回可用的分镜");
  const authorized = new Set(choices.map((shot) => shot.id));
  const seen = new Set<string>();
  const shots = result.shots.map((shot) => {
    if (!shot || !authorized.has(shot.id) || seen.has(shot.id) || typeof shot.prompt !== "string" || !shot.prompt.trim() || shot.prompt.length > 3800 || /\b[PR]\d+\b|\bimage\s+\d+\b/i.test(shot.prompt)) {
      throw new Error("系列规划返回了未授权的分镜、重复分镜或无效提示词");
    }
    seen.add(shot.id);
    return { id: shot.id, prompt: shot.prompt.trim(), ratio: shot.ratio && RATIOS.has(shot.ratio) ? shot.ratio : undefined };
  });
  return { style: result.style.trim().slice(0, 600), background: /^#[a-f\d]{6}$/i.test(result.background) ? result.background : "#F1F1F1", conflict: result.conflict === true, shots };
}
