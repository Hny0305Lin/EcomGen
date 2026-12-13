import type { PromptLanguage } from "@ecomgen/contracts";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

const copyLine = Type.String({ minLength: 1, maxLength: 180 });

export const TEXT_CREATIVE_COPY = Type.Object({
  topLines: Type.Array(copyLine, { minItems: 3, maxItems: 3 }),
  detailTitle: copyLine,
  detailHighlights: Type.Array(copyLine, { minItems: 3, maxItems: 3 }),
  detailBody: Type.Array(copyLine, { minItems: 1, maxItems: 2 }),
}, { additionalProperties: false });

/** 选中「文字创意内容」时才加载的分镜提示词。 */
export const TEXT_CREATIVE_PLANNING_PROMPT = `# Fixed text creative detail page
- This fixed shot is ONE infographic item made of two vertically stacked sections. Its layout takes priority over generic infographic template layouts and feature counts.
- Upper section: use a large on-body photo for apparel, or an in-use view for other products. Put three short lines above the photo. Line 1 connects a visible signature feature to its construction and visual effect. Line 2 gives another visible design detail and its practical use or visible effect. Line 3 describes the overall style or a suitable use occasion.
- Lower section: use a short title built from two compatible material, texture or wear/use cues, one large evidence-aligned close-up underneath, and a light card over the lower margin of the photo. The card contains three distinct, brief benefits or visible details with simple icons in one row, followed by one or two short lines about what the image shows or how it feels or is used.
- Generate the exact visible wording in the project's effective copy language as textCreative: {"topLines":[string,string,string],"detailTitle":string,"detailHighlights":[string,string,string],"detailBody":[string] or [string,string]}. Use a single line per string, with no leading or trailing whitespace. Return textCreative only for this fixed shot; all other items in this response must use null.
- Match each feature to the same product in PRODUCT assets or a project verified fact. Use verifiable facts only from verifiedFacts, and describe visible color, texture, shape and construction from product images. Where material composition, breathability, odor, performance, or comfort is unverified, use observable details instead. Do not borrow claims, product details, brand marks or wording from layout/style references, and obey prohibitedClaims.
- In promptInstruction for this shot, describe the product identity, image references, framing, camera, lighting and campaign style for both photos. Use the same SKU in both. Keep both text areas free of props; leave the exact visible words to textCreative. Do not forbid readable text for this shot or add any unrequested badge, price, caption or extra text. Keep the full two-section page and bottom card inside the canvas.`;

/** 将已校验的文字按固定区域放入最终生图 Prompt。 */
export function appendTextCreativeLayout(prompt: string, value: unknown, language: PromptLanguage): string {
  if (!Value.Check(TEXT_CREATIVE_COPY, value)) {
    const error = Value.Errors(TEXT_CREATIVE_COPY, value).First();
    throw new Error(`文字创意内容 requires valid textCreative with 3 topLines, a detailTitle, 3 detailHighlights, and 1 or 2 detailBody lines. ${error?.path ?? ""} ${error?.message ?? ""}`.trim());
  }
  const quoted = (lines: string[]) => lines.map((line) => JSON.stringify(line)).join(" / ");
  const { topLines, detailTitle, detailHighlights, detailBody } = value;
  const lines = [...topLines, detailTitle, ...detailHighlights, ...detailBody];
  if (lines.some((line) => !line.trim() || line.trim() !== line || /[\r\n\u2028\u2029]/.test(line))) {
    throw new Error("Each textCreative string must be one non-empty line without leading or trailing whitespace");
  }
  if ([topLines, detailHighlights, detailBody].some((group) => new Set(group).size !== group.length)) {
    throw new Error("Each textCreative group must contain distinct lines");
  }
  const layout = language === "ENGLISH"
    ? [
      "Compose a single vertical e-commerce detail page with two stacked sections. Keep every photo and text region inside the canvas, with clear mobile-readable typography and consistent margins.",
      `Upper section: place exactly these three lines above a large product-in-use or on-body photo. Each slash separates a line: ${quoted(topLines)}.`,
      `Lower section: place the title ${JSON.stringify(detailTitle)} above a large close-up of the same product's relevant details. Overlap the photo's lower edge with a light, opaque copy card. In the card, show one simple icon above each of these three labels in an evenly spaced row: ${quoted(detailHighlights)}. Below that row, place these lines of supporting copy: ${quoted(detailBody)}.`,
      "Reproduce the quoted text exactly without adding text, quotation marks or separator slashes. Keep the copy areas clear of product details and props.",
    ]
    : [
      "输出一张纵向电商详情图，上下两屏连续排布。照片和文案都完整留在画幅内，统一边距，保证手机端文字清晰。",
      `第一屏：上方依次放以下三行文案，每条单独一行，下方放大幅同款商品上身或使用效果图：${quoted(topLines)}。`,
      `第二屏：标题 ${JSON.stringify(detailTitle)} 放在同款商品的细节特写上方。用浅色不透明文字卡叠放在照片下沿，在卡片里横向等距排三组图标与文字，每组图标下用对应短词：${quoted(detailHighlights)}。该行下方放说明文案，每条单独一行：${quoted(detailBody)}。`,
      "逐字呈现引号内文案，画面上省去外层引号和分隔斜杠，不另添文字。文案区域避开商品细节和道具。",
    ];
  return [prompt.trim(), ...layout].join("\n\n");
}
