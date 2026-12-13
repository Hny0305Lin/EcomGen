import { DEFAULT_DRESS_FORM_COLOR_MATCH_PROP, DRESS_FORM_COLOR_MATCH_VIEW, type DressFormColorMatchProp, type DressFormShot, type PromptLanguage } from "@ecomgen/contracts";

const directions: Record<DressFormShot["view"], Record<PromptLanguage, string>> = {
  front: { CHINESE: "镜头正对人台胸前中线，0° 正面，左右肩线位置均衡。", ENGLISH: "Center the camera on the front midline of the chest at 0°, with both shoulders balanced." },
  left: { CHINESE: "镜头正对人台自身左侧，离正面轴 90°。画面里人台胸前轮廓朝画面左方，仅展示真实左侧，保留左右不对称结构。", ENGLISH: "Shoot the dress form's own left side in true profile, 90° from the front axis. The front silhouette points to the left of the frame. Preserve asymmetrical garment construction." },
  right: { CHINESE: "镜头正对人台自身右侧，离正面轴 90°。画面里人台胸前轮廓朝画面右方，仅展示真实右侧，保留左右不对称结构。", ENGLISH: "Shoot the dress form's own right side in true profile, 90° from the front axis. The front silhouette points to the right of the frame. Preserve asymmetrical garment construction." },
  back: { CHINESE: "镜头正对人台后背中线，180° 背面，只呈现服装后身。", ENGLISH: "Center the camera on the back midline at 180°, showing the back of the garment." },
  "front-left-45": { CHINESE: "从正面向人台自身的左侧转 45°，以正前胸与左侧身构成单一斜前视角，左肩更靠近镜头，胸前轮廓朝画面左方。", ENGLISH: "Move the camera 45° from straight front toward the dress form's own left. Show the chest and left side together in a single view, with the left shoulder nearer and the front contour pointing toward frame left." },
  "front-right-45": { CHINESE: "从正面向人台自身的右侧转 45°，以正前胸与右侧身构成单一斜前视角，右肩更靠近镜头，胸前轮廓朝画面右方。", ENGLISH: "Move the camera 45° from straight front toward the dress form's own right. Show the chest and right side together in a single view, with the right shoulder nearer and the front contour pointing toward frame right." },
  "front-three-quarter": { CHINESE: "从正面斜转约 45°，在同一个取景里展示前身与有原图依据的侧身。", ENGLISH: "Shoot about 45° from the front, showing the front and a side supported by a supplied product photo in one frame." },
  "back-three-quarter": { CHINESE: "从背面斜转约 45°，在同一个取景里展示后身与有原图依据的侧身。", ENGLISH: "Shoot about 45° from the rear, showing the back and a side supported by a supplied product photo in one frame." },
  detail: { CHINESE: "在人台上近摄一个商品原图可见的工艺细节，保留它与服装轮廓的关系。", ENGLISH: "On the form, photograph one construction detail visible in a supplied product image, keeping its relationship to the garment silhouette clear." },
  "back-left-45": { CHINESE: "从正后方向人台自身左侧移 45°，同框拍摄后身和左侧身，左肩离镜头更近。", ENGLISH: "Move 45° from straight rear toward the form's own left. Show the back and left side in one frame, with the left shoulder nearer." },
  "back-right-45": { CHINESE: "从正后方向人台自身右侧移 45°，同框拍摄后身和右侧身，右肩离镜头更近。", ENGLISH: "Move 45° from straight rear toward the form's own right. Show the back and right side in one frame, with the right shoulder nearer." },
  "detail-upper": { CHINESE: "在人台上近摄原图可见的上部结构，围绕领口、肩带、上缘或上部开合任选一个重点。", ENGLISH: "Crop tightly on one visible upper construction feature such as a neckline, strap, upper edge or upper closure, on the form." },
  "detail-fabric": { CHINESE: "近摄服装原图可见的一处面料，取景突出纹理、印花或织物光泽，保留面料的真实比例。", ENGLISH: "Use a close crop of a fabric area visible in the reference, emphasizing texture, pattern or sheen at its true scale." },
  "detail-hem": { CHINESE: "在人台上近摄原图可见的衣摆、袖口或其他下缘，取景突出边缘处理和自然垂坠。", ENGLISH: "On the form, crop in on a visible hem, cuff or other lower edge, showing its finish and natural drape." },
  accessories: { CHINESE: "单机位拍实体人台和旁边的道具，人台穿着的服装是主角，给道具留出独立摆放空间。", ENGLISH: "Use one camera position for the dressed physical form and the props beside it. Keep the garment dominant and leave separate space for the props." },
  "accessories-collar": {
    CHINESE: "从右前斜角拍摄完整服装，人台居中略偏左。在画面右下独立矮台上平放一只哑光项圈和一枚小铃铛，扣环与铃铛以弱轮廓光勾边。人台与矮台留出间距，项圈和矮台保留接触阴影。",
    ENGLISH: "Photograph the complete garment from a front-right oblique angle and set the form just left of center. Lay a matte collar and a small bell on a separate low plinth at lower right. Edge-light the buckle and bell gently. Leave space between the form and plinth and retain contact shadows.",
  },
  "accessories-candle": {
    CHINESE: "从左前斜角拍摄完整服装与侧边矮台。把一根点亮的蜡烛放在矮台的耐热托碟上，与布料留出清晰间距。蜡烛的光只在托碟、台面和最近的人台边缘形成微弱暖色反光，亮度随距离衰减，远侧由低亮度斜侧主光保留服装纹理。",
    ENGLISH: "Frame the complete garment and side plinth from a front-left oblique angle. Set one lit candle on a heatproof saucer on the plinth, visibly separated from the fabric. Let it cast a faint warm reflection on the saucer, plinth and nearest edge of the form, with brightness falling off with distance. Let the dim oblique key preserve fabric detail on the far side.",
  },
  "accessories-leg-ring": {
    CHINESE: "使用带腿段的同款米白色哑光塑料实体人台。从右前方以稍低的机位同框拍服装下缘、人台塑料腿段及支架。把腿环实体环扣在一侧可见的哑光塑料大腿上，露出扣件与贴合阴影。保留原款下缘和垂坠，腿环置于自然露出的腿段。",
    ENGLISH: "Use a matching matte ivory plastic dress form with leg sections. Frame the garment's lower edge, the plastic leg and floor stand together from a slightly low front-right camera. Fasten a leg ring around one visible matte plastic thigh, showing the buckle and contact shadow. Preserve the garment's original hem and drape and place the ring on the naturally exposed leg section.",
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

/** 规划与下发共用棚景灯位，避免重做时漂移。 */
export const DRESS_FORM_STUDIO_LIGHTING: Record<PromptLanguage, string> = {
  CHINESE: "使用哑光黑无缝棚景与低亮度左上斜侧柔光，以极弱轮廓光勾出深色衣料边缘。保持黑底，同时让服装纹理、剪裁和人台塑料高光可读。保留地面接触阴影，禁止死黑吞没服装或大面积过曝。",
  ENGLISH: "Use a matte black studio sweep and a dim, soft upper-left oblique key. Use a very low rim light to separate dark fabric from the black backdrop. Keep garment texture, tailoring and plastic highlights legible, with grounded contact shadows and no crushed fabric detail or blown highlights.",
};

const propDirection: Record<PromptLanguage, string> = {
  CHINESE: "只用本镜说明中选定、与服装协调的一至两组陈列道具。项圈、铃铛、同色小道具或盘放的陈列鞭可置于人台旁的低台上，分开摆放并保留接触阴影。若选用腿环，将它实际环扣在可见的哑光塑料大腿上，使用带腿段的人台，取景须包含固定位置。若选用点亮的蜡烛，将其置于离布料有间距的侧边低台，仅让邻近道具、地面和邻近人台边缘出现微弱暖色反光，亮度随距离衰减，主光方向和黑背景保持一致。额外陈列品在视觉上独立于服装，不加随附或套装文案。",
  ENGLISH: "Use only one or two small groups of coordinated styling props named in the shot notes. Display a collar, bells, color-coordinated small props or a coiled display whip on a low stand beside the form, with physical separation and contact shadows. If a leg ring is selected, fasten it around a visible matte plastic thigh of a dress form with a leg section and include the attachment in the frame. If a lit candle is selected, set it on a separate low plinth away from fabric. Give only the adjacent objects, floor and nearby edge of the form a faint warm reflection that falls off with distance. Retain the oblique key and black backdrop. Keep styling props visually distinct from the garment, without bundle or inclusion claims.",
};

/** 规划和出图共用镜头构图。 */
export function dressFormShotComposition(shot: DressFormShot, language: PromptLanguage): string {
  return directions[shot.view][language];
}

/** 单镜重做也须遵守原镜头定义，Worker 在最终下发时重新附加此指令。 */
export function dressFormGenerationDirection(shot: DressFormShot, language: PromptLanguage, prop: DressFormColorMatchProp = DEFAULT_DRESS_FORM_COLOR_MATCH_PROP): string {
  const composition = dressFormShotComposition(shot, language);
  const direction = shot.view === DRESS_FORM_COLOR_MATCH_VIEW ? `${composition} ${colorMatchPropDirections[prop.id][language]}` : composition;
  const extraPropDirection = shot.view === "accessories" ? propDirection[language] : shot.view.startsWith("accessories-")
    ? (language === "ENGLISH" ? "Use only the named props as static styling with no bundle or inclusion claims." : "仅使用本镜指定的静态陈列道具。去掉随附、套装或促销文案。")
    : (language === "ENGLISH" ? "Keep the frame clear of styling props and accessories other than those belonging to the documented garment." : "画面只保留原款服装已有的部件及配饰，留出干净的商品轮廓。");
  if (language === "ENGLISH") {
    return [
      `Required camera direction. ${direction}`,
      "Create one photograph, one angle, one garment and one physical dress form. Preserve the exact garment identity and each visible construction detail using the supplied product photos. Let gravity shape the fabric. Keep uncertain areas visually quiet and avoid invented seams, fasteners, prints, hardware or claims.",
      "Use the same matte ivory molded-plastic headless dress form with a visible neck cap and floor stand. Show exposed parts only where the actual garment leaves them visible. Keep subtle plastic highlights and contact shadows where fabric meets the form and the stand meets the studio floor. For full views, maintain a level camera, waist-height viewpoint, normal portrait perspective and consistent full-garment framing.",
      DRESS_FORM_STUDIO_LIGHTING.ENGLISH,
      extraPropDirection,
      "Avoid cutout edges, floating clothing, invisible support, live models, mirrored duplicates, grids and split panels. Keep this camera direction and physical setup if the shot notes conflict.",
    ].join("\n");
  }
  return [
    `固定拍摄方向。 ${direction}`,
    "只拍一张单视角照片，画面只出现一件商品和一个实体人台。以商品原图为准，保留款式、颜色、比例和可见结构，让布料自然垂坠。素材未覆盖的区域低调处理，不增加无依据的接缝、开合结构、印花、五金或卖点。",
    "统一使用有颈盖和落地支架的米白色哑光塑料无头人台。颈盖、肩部等露出范围随原款服装决定。保留轻微塑料高光、布料接触处的阴影，以及支架落地的阴影。全景统一采用腰线高度的水平机位、正常人像透视和完整服装取景。",
    DRESS_FORM_STUDIO_LIGHTING.CHINESE,
    extraPropDirection,
    "避免抠图边缘、悬浮衣物、隐形支撑、真人模特、镜像复制、宫格和分屏。若镜头补充说明有冲突，以本段拍摄方向和实体人台布置为准。",
  ].join("\n");
}
