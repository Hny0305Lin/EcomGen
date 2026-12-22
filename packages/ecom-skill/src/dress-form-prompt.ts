import { DEFAULT_DRESS_FORM_COLOR_MATCH_PROP, DRESS_FORM_COLOR_MATCH_VIEW, type DressFormColorMatchProp, type DressFormShot, type PromptLanguage } from "@ecomgen/contracts";

const directions: Record<DressFormShot["view"], Record<PromptLanguage, string>> = {
  front: { CHINESE: "镜头正对人台胸前中线，0° 正面，左右肩线位置均衡。", ENGLISH: "Center the camera on the front midline of the chest at 0°, with both shoulders balanced." },
  left: { CHINESE: "镜头正对人台自身左侧，离正面轴 90°。画面里人台胸前轮廓朝画面左方，仅展示真实左侧，保留左右不对称结构。", ENGLISH: "Shoot the dress form's own left side in true profile, 90° from the front axis. The front silhouette points to the left of the frame. Preserve asymmetrical garment construction." },
  right: { CHINESE: "镜头正对人台自身右侧，离正面轴 90°。画面里人台胸前轮廓朝画面右方，仅展示真实右侧，保留左右不对称结构。", ENGLISH: "Shoot the dress form's own right side in true profile, 90° from the front axis. The front silhouette points to the right of the frame. Preserve asymmetrical garment construction." },
  back: { CHINESE: "镜头正对人台后背中线，180° 背面，只呈现服装后身。", ENGLISH: "Center the camera on the back midline at 180°, showing the back of the garment." },
  "front-left-45": { CHINESE: "从正面向人台自身的左侧转 45°，以正前胸与左侧身构成单一斜前视角，左肩更靠近镜头，胸前轮廓朝画面左方。", ENGLISH: "Show a 45° front view of the dress form's own left. Show the chest and left side together in a single view, with the left shoulder nearer and the front contour pointing toward frame left." },
  "front-right-45": { CHINESE: "从正面向人台自身的右侧转 45°，以正前胸与右侧身构成单一斜前视角，右肩更靠近镜头，胸前轮廓朝画面右方。", ENGLISH: "Show a 45° front view of the dress form's own right. Show the chest and right side together in a single view, with the right shoulder nearer and the front contour pointing toward frame right." },
  "front-three-quarter": { CHINESE: "从正面斜转约 45°，在同一个取景里展示前身与有原图依据的侧身。", ENGLISH: "Shoot about 45° from the front, showing the front and a side supported by a supplied product photo in one frame." },
  "back-three-quarter": { CHINESE: "从背面斜转约 45°，在同一个取景里展示后身与有原图依据的侧身。", ENGLISH: "Shoot about 45° from the rear, showing the back and a side supported by a supplied product photo in one frame." },
  detail: { CHINESE: "在人台上近摄一个商品原图可见的工艺细节，保留它与服装轮廓的关系。", ENGLISH: "On the form, photograph one construction detail visible in a supplied product image, keeping its relationship to the garment silhouette clear." },
  "back-left-45": { CHINESE: "呈现人台自身左后 45° 视角，同框拍摄后身和左侧身，左肩离镜头更近。", ENGLISH: "Show a 45° rear view of the form's own left. Show the back and left side in one frame, with the left shoulder nearer." },
  "back-right-45": { CHINESE: "呈现人台自身右后 45° 视角，同框拍摄后身和右侧身，右肩离镜头更近。", ENGLISH: "Show a 45° rear view of the form's own right. Show the back and right side in one frame, with the right shoulder nearer." },
  "detail-upper": { CHINESE: "在人台上近摄原图可见的上部结构，围绕领口、肩带、上缘或上部开合任选一个重点。", ENGLISH: "Crop tightly on one visible upper construction feature such as a neckline, strap, upper edge or upper closure, on the form." },
  "detail-fabric": { CHINESE: "近摄服装原图可见的一处面料，取景突出纹理、印花或织物光泽，保留面料的真实比例。", ENGLISH: "Use a close crop of a fabric area visible in the reference, emphasizing texture, pattern or sheen at its true scale." },
  "detail-hem": { CHINESE: "在人台上近摄原图可见的衣摆、袖口或其他下缘，取景突出边缘处理和自然垂坠。", ENGLISH: "On the form, crop in on a visible hem, cuff or other lower edge, showing its finish and natural drape." },
  accessories: { CHINESE: "单机位拍实体人台和旁边的道具，人台穿着的服装是主角，给道具留出独立摆放空间。", ENGLISH: "Use one camera position for the dressed physical form and the props beside it. Keep the garment dominant and leave separate space for the props." },
  "accessories-collar": {
    CHINESE: "从右前斜角拍摄完整服装，人台居中略偏左。在画面右下独立矮台上平放一只哑光项圈和一枚小铃铛，扣环与铃铛以弱轮廓光勾边。人台与矮台留出间距，项圈和矮台保留接触阴影。",
    ENGLISH: "Photograph the complete garment from a front-right oblique angle and set the form just left of center. Lay a matte collar and a small bell on a separate low plinth at lower right. Edge-light the buckle and bell gently. Leave space between the form and plinth and retain contact shadows.",
  },
  "accessories-candle": {
    CHINESE: "从左前斜角拍摄完整服装与侧边矮台。把一根点亮的蜡烛放在矮台的耐热托碟上，与布料留出清晰间距。烛光只在托碟和附近桌面形成微弱暖色反光，亮度随距离衰减，保持人台和服装原色。",
    ENGLISH: "Frame the complete garment and side plinth from a front-left oblique angle. Set one lit candle on a heatproof saucer on the plinth, visibly separated from the fabric. Confine the faint warm reflection to the saucer and nearby tabletop with natural falloff. Preserve the form and garment colors.",
  },
  "accessories-leg-ring": {
    CHINESE: "从右前方以稍低的机位同框拍服装下缘、人台短腿段及其与桌面的接触处。把腿环实体环扣在一侧可见的哑光塑料大腿上，露出扣件与贴合阴影。保留原款下缘和垂坠，腿环置于自然露出的腿段。",
    ENGLISH: "Frame the garment's lower edge, the short plastic thigh sections and their contact with the tabletop from a slightly low front-right camera. Fasten a leg ring around one visible matte plastic thigh, showing the buckle and contact shadow. Preserve the garment's original hem and drape and place the ring on the naturally exposed leg section.",
  },
  [DRESS_FORM_COLOR_MATCH_VIEW]: {
    CHINESE: "略偏斜前拍摄穿衣人台与一旁的独立矮台。服装轮廓完整可辨，矮台仅摆放本镜选定的一件道具，配色呼应商品原图，保留其轮廓及与台面的接触阴影。",
    ENGLISH: "Use a slightly oblique front view to frame the dressed form and a separate low plinth. Keep the whole garment legible. Place only the selected prop on the plinth, coordinate it with the garment's color, and retain its outline and contact shadow.",
  },
};

const colorMatchPropDirections: Record<DressFormColorMatchProp["id"], Record<PromptLanguage, string>> = {
  "cross-buckle": {
    CHINESE: "平放一件成人用品类皮革十字扣，能看清十字形皮带交汇、外缘车线和金属扣件。",
    ENGLISH: "Lay one adult accessory leather cross buckle flat so the crossed straps, edge stitching and metal hardware are legible.",
  },
  "feather-wand": {
    CHINESE: "斜放一件成人用品类羽毛棒，能看清完整羽簇、握柄和羽毛自然落在台面的位置。",
    ENGLISH: "Place one adult accessory feather wand diagonally. Show the complete feather tuft, handle and where the feathers rest on the plinth.",
  },
  "mouth-ring": {
    CHINESE: "平放一件成人用品类口环，带件展开，正对镜头展示中空圆环和连接处，让圆环从带件的轮廓中清晰分离。",
    ENGLISH: "Lay one adult accessory mouth ring flat with its straps spread. Show the open circular ring facing the camera, with its attachment points and outline clearly visible apart from the straps.",
  },
};

const previousColorMatchDirections: Record<PromptLanguage, string> = {
  CHINESE: "从微俯的斜前方同框拍摄穿衣人台与一旁的双层矮台。依商品原图的主色陈列一件同色小型成人道具玩具，上层平放；下层盘放一条陈列鞭。让两件道具各自保留轮廓、接触阴影与摆放空间，服装保持完整可辨。",
  ENGLISH: "Use a slightly elevated front oblique camera to frame the dressed form and an adjacent two-tier low stand. Set a small adult display toy matching the garment's main color on the upper tier and lay a coiled display whip on the lower tier. Give each prop a distinct outline, contact shadow and space. Keep the complete outfit legible.",
};

/** 替换第 4 版自动生成的双层矮台指令，保留其他分镜说明。 */
export function updateDressFormColorMatchPrompt(prompt: string): string {
  const composition = directions[DRESS_FORM_COLOR_MATCH_VIEW];
  return prompt
    .replaceAll(previousColorMatchDirections.CHINESE, composition.CHINESE)
    .replaceAll(previousColorMatchDirections.ENGLISH, composition.ENGLISH);
}

/** 规划、自动追加的道具镜头与单镜重做共用同一布景和色温。 */
export const DRESS_FORM_TABLETOP: Record<PromptLanguage, string> = {
  CHINESE: "整组使用同一具带颈盖、短腿段的无头哑光塑料半身人台，躯干直立，平底直接坐落在深胡桃木桌面上，贴合处有柔和接触阴影。不出现支杆、独立底座或悬空缝隙。颈盖、肩、躯干和腿段统一为暖米白色 #E8DFD1，暗部仍能看出米白底色，禁止变成黑色、灰色或金属质感。固定左上方大面积柔光和正面补光，白平衡 5000 K，曝光一致，保留深色衣料纹理。参考图中的人台、肤色和背景不参与配色，服装原色不变。暖灰墙前，桌面右后方固定一只虚化的浅灰小陶瓷花瓶，插一枝细叶，低对比，避开服装轮廓。花瓶仅作背景。",
  ENGLISH: "Use the same upright headless matte plastic torso with a neck cap and short thigh sections. Its flat bottom rests directly on a dark walnut tabletop with a soft contact shadow, no pole, separate base or gap. Keep the cap, shoulders, torso and thighs warm ivory #E8DFD1, still visibly ivory in shadow. Avoid black, gray or metallic forms. Lock the soft upper-left key, frontal fill, exposure and 5000 K white balance. Resolve dark textile detail. Preserve garment colors independently of any form, skin or backdrop in the references. Against a warm gray wall, keep one small soft-focus pale gray ceramic vase with a leafy stem at the back right of the table. Keep this low-contrast background accent clear of the garment silhouette.",
};

const fullView: Record<PromptLanguage, string> = {
  CHINESE: "固定腰高平视机位、焦距和拍摄距离，仅转动穿衣人台。完整拍入颈盖、整件服装和底部接触处，人台约占画面高度的 80%，下方留出一小段可见桌面，侧面也不拉远。",
  ENGLISH: "Keep a level waist-height camera, focal length and distance fixed. Rotate only the dressed form. Include the neck cap, whole garment and contact point, with the form filling about 80% of frame height and a strip of tabletop visible below. Keep the same scale in profile.",
};

const detailView: Record<PromptLanguage, string> = {
  CHINESE: "保持同一布景与人台颜色，紧凑取景突出工艺，桌面和花瓶可以在画外。",
  ENGLISH: "Keep the same set and form color. Crop tightly on the construction detail, allowing the table and vase to fall outside the frame.",
};

const propDirection: Record<PromptLanguage, string> = {
  CHINESE: "桌面前景只用本镜选定的一至两组陈列道具。小件分开放在人台旁的桌上矮台，保留接触阴影。腿环须实际扣在可见的哑光塑料大腿上，拍清固定位置。点亮的蜡烛须远离布料，暖色反光仅限附近桌面。道具与服装分明，去掉随附或套装文案。",
  ENGLISH: "Use only the one or two styling groups named in the shot notes in the foreground. Separate small pieces on a low tabletop plinth beside the form with contact shadows. Show any leg ring fastened around a visible matte plastic thigh. Keep any lit candle clear of fabric and its warm reflection local to the tabletop. Keep props distinct from the garment, without bundle or inclusion claims.",
};

/** 取出分镜补充说明。只替换明确的棚拍用语，不能把“黑底暗红龙纹”等服装描述改色。 */
export function dressFormShotNotes(prompt: string): string {
  return prompt
    .replaceAll(DRESS_FORM_TABLETOP.CHINESE, "")
    .replaceAll(DRESS_FORM_TABLETOP.ENGLISH, "")
    .replaceAll("人台塑料腿段及支架", "人台短腿段及其与桌面的接触处")
    .replaceAll("金属颈杆与底座", "哑光颈盖与平底")
    .replace(/人台(?:带|和|与|及)(?:同一)?(?:低矮)?落地底座/g, "人台，平底直接贴桌")
    .replace(/(?:低矮)?落地(?:支架|支座|底座)|固定底座|人台金属支撑杆/g, "贴桌平底")
    .replace(/(?:低矮|紧凑)?底座[的及]?落地点/g, "人台与桌面的接触处")
    .replace(/(?:底座)?(?:落地|接地|地面)的?(?:接触)?阴影|底座接触阴影/g, "桌面接触阴影")
    .replace(/(?:贴桌平底|底座)(?:接地|落地)/g, "底部贴合桌面")
    .replace(/(?:背景到地面为|背景和地面连成)?纯?哑光?纯?黑色?(?:无缝影棚背景|影棚无缝背景|无缝影棚弧幕|无缝棚景|摄影棚弧形背景和同材质地面|背景)(?:与地面)?/g, "暖灰墙与胡桃木桌面")
    .replaceAll("背景和地面连续过渡为哑光黑", "暖灰墙与胡桃木桌面分明")
    .replace(/与(?:黑色背景|黑底(?=[。，；]|粘连))/g, "与暖灰背景")
    .replaceAll("黑底弱斜光", "桌面柔光")
    .replaceAll("保持黑底，同时让服装纹理", "让服装纹理")
    .replaceAll("托碟、台面和最近的人台边缘", "托碟和附近桌面")
    .replace(/(?:低照度|低亮度)(?=、约\s*\d{4}\s*开尔文|的?[左上斜侧向中性白柔和主]{1,7}光)/g, "均匀")
    .replace(/(色温|白平衡|主光（|约)\s*[3-7]\d{3}\s*(?:开尔文|K\b)/g, "$1 5000 K")
    .replaceAll("5000 K暖中性光线", "5000 K 中性光线")
    .replace(/\b(?:a )?(?:grounded (?:floor )?|floor[- ](?:standing )?)stand\b/gi, "a flat bottom resting on the tabletop")
    .replace(/\b(?:matte )?black (?:studio sweep|backdrop|seamless background)/gi, "warm gray wall")
    .replaceAll("saucer, plinth and nearest edge of the form", "saucer and nearby tabletop")
    .replace(/\b(?:dim, soft upper-left oblique key|dim oblique key)\b/gi, "soft upper-left key with fill")
    .replace(/\b[3-7]\d{3}\s*K(?= (?:white balance|key light|lighting)\b)/gi, "5000 K")
    .trim();
}

/** 规划和出图共用镜头构图。 */
export function dressFormShotComposition(shot: DressFormShot, language: PromptLanguage): string {
  return directions[shot.view][language];
}

/** 单镜重做也须遵守原镜头定义，Worker 在最终下发时重新附加此指令。 */
export function dressFormGenerationDirection(shot: DressFormShot, language: PromptLanguage, prop: DressFormColorMatchProp = DEFAULT_DRESS_FORM_COLOR_MATCH_PROP): string {
  const composition = dressFormShotComposition(shot, language);
  const direction = shot.view === DRESS_FORM_COLOR_MATCH_VIEW ? `${composition} ${colorMatchPropDirections[prop.id][language]}` : composition;
  const framing = shot.role === "DETAIL" ? detailView[language] : shot.role === "SCENE" ? "" : fullView[language];
  const extraPropDirection = shot.view === "accessories" ? propDirection[language] : shot.view.startsWith("accessories-")
    ? (language === "ENGLISH" ? "Use only the named foreground props as static styling on the table, with no bundle or inclusion claims." : "桌面前景仅使用本镜指定的静态陈列道具。去掉随附、套装或促销文案。")
    : (language === "ENGLISH" ? "Keep the foreground free of extra props. Include only accessories documented for this garment." : "前景只保留穿衣人台和原款配饰，留出干净的商品轮廓。");
  if (language === "ENGLISH") {
    return [
      `Required camera direction. ${direction}`,
      "Create one photograph, one angle, one garment and one physical dress form. Preserve the exact garment identity and each visible construction detail using the supplied product photos. Let gravity shape the fabric. Keep uncertain areas visually quiet and avoid invented seams, fasteners, prints, hardware or claims.",
      DRESS_FORM_TABLETOP.ENGLISH,
      framing,
      extraPropDirection,
      "Avoid cutout edges, floating clothing, invisible support, live models, mirrored duplicates, grids and split panels. These directions override any conflicting notes about framing, form color, support, lighting or background.",
    ].filter(Boolean).join("\n");
  }
  return [
    `固定拍摄方向。 ${direction}`,
    "只拍一张单视角照片，画面只出现一件商品和一个实体人台。以商品原图为准，保留款式、颜色、比例和可见结构，让布料自然垂坠。素材未覆盖的区域低调处理，不增加无依据的接缝、开合结构、印花、五金或卖点。",
    DRESS_FORM_TABLETOP.CHINESE,
    framing,
    extraPropDirection,
    "避免抠图边缘、悬浮衣物、隐形支撑、真人模特、镜像复制、宫格和分屏。分镜说明中的角度、人台颜色、支撑方式、灯光或背景如有冲突，均以本段为准。",
  ].filter(Boolean).join("\n");
}
