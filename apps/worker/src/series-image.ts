import sharp, { type OverlayOptions } from "sharp";
import { SERIES_SHOTS, type ImageAspectRatio, type SeriesShot } from "@ecomgen/contracts";

/** 商品证据使用原图像素。仅按标注点裁切、等比缩放和排版。 */
export async function renderSeriesSource(input: Buffer, shot: SeriesShot, ratio: ImageAspectRatio, resolution: string): Promise<Buffer> {
  const source = await sharp(input).rotate().toBuffer({ resolveWithObject: true });
  const [rw, rh] = ratio === "AUTO" ? [source.info.width, source.info.height] : ratio.split(":").map(Number);
  const width = resolution === "4K" ? 2160 : resolution === "2K" ? 1440 : 960;
  const height = Math.round(width * rh! / rw!);
  let photo = sharp(source.data);
  let points = shot.annotations;
  if (shot.shotId.startsWith("detail-") && points.length) {
    const [point] = points;
    const cropWidth = Math.max(1, Math.round(source.info.width * 0.46));
    const cropHeight = Math.max(1, Math.round(source.info.height * 0.46));
    const left = Math.max(0, Math.min(source.info.width - cropWidth, Math.round(point!.x * source.info.width - cropWidth / 2)));
    const top = Math.max(0, Math.min(source.info.height - cropHeight, Math.round(point!.y * source.info.height - cropHeight / 2)));
    photo = photo.extract({ left, top, width: cropWidth, height: cropHeight });
    points = [{ ...point!, x: (point!.x * source.info.width - left) / cropWidth, y: (point!.y * source.info.height - top) / cropHeight }];
  }
  const margin = Math.round(width * 0.055);
  const footer = points.length ? Math.round(width * (0.055 + 0.071 * points.length)) : 0;
  const imageHeight = height - footer;
  const resized = await photo.resize(width - 2 * margin, imageHeight - 2 * margin, { fit: "inside" }).png().toBuffer({ resolveWithObject: true });
  const left = Math.floor((width - resized.info.width) / 2);
  const top = Math.floor((imageHeight - resized.info.height) / 2);
  const overlays: OverlayOptions[] = [{ input: resized.data, left, top }];
  if (points.length) {
    const fontSize = Math.min(width * 0.039, width * 0.82 / Math.max(...points.map((point) => Array.from(point.label).length)));
    const elements = points.map((point, index) => {
      const x = left + point.x * resized.info.width;
      const y = top + point.y * resized.info.height;
      const onLeft = x <= width / 2;
      const gutter = margin * (0.46 + index * 0.2);
      const anchorX = onLeft ? gutter : width - gutter;
      const endX = onLeft ? margin : width - margin;
      const labelX = onLeft ? margin * 1.25 : width - margin * 1.25;
      const labelY = imageHeight + width * (0.047 + index * 0.071);
      return `<path d="M ${x} ${y} H ${anchorX} V ${labelY - fontSize / 4} H ${endX}" fill="none" stroke="#fff" stroke-width="${width * 0.006}"/>
        <path d="M ${x} ${y} H ${anchorX} V ${labelY - fontSize / 4} H ${endX}" fill="none" stroke="#17212b" stroke-width="${width * 0.0026}"/>
        <circle cx="${x}" cy="${y}" r="${width * 0.009}" fill="#17212b" stroke="white" stroke-width="${width * 0.003}"/>
        <text x="${labelX}" y="${labelY}" fill="#17212b" text-anchor="${onLeft ? "start" : "end"}" font-family="Microsoft YaHei, Noto Sans CJK SC, WenQuanYi Zen Hei, sans-serif" font-size="${fontSize}">${escapeSvg(point.label)}</text>`;
    });
    overlays.push({ input: svg(width, height, `<rect x="0" y="${imageHeight}" width="${width}" height="${footer}" fill="#F5F6F7"/>${elements.join("")}`) });
  }
  return sharp({ create: { width, height, channels: 3, background: shot.background } }).composite(overlays).png().toBuffer();
}

/** AI 示意随单图落盘，之后预览、下载、长图和切片使用同一份像素。 */
export async function markSeriesIllustration(input: Buffer, ratio: ImageAspectRatio, background: string): Promise<Buffer> {
  const source = await sharp(input).rotate().png().toBuffer({ resolveWithObject: true });
  const width = Math.max(600, source.info.width);
  const [rw, rh] = ratio === "AUTO" ? [source.info.width, source.info.height] : ratio.split(":").map(Number);
  const height = Math.round(width * rh! / rw!);
  const band = Math.max(35, Math.round(width * 0.072));
  const image = await sharp(source.data).resize(width, height - band, { fit: "contain", background }).png().toBuffer();
  const label = svg(width, band, `<rect width="100%" height="100%" fill="#17212b"/><text x="${width * 0.04}" y="${band * 0.67}" fill="#fff" font-family="sans-serif" font-size="${band * 0.47}">AI GENERATED ILLUSTRATION</text>`);
  return sharp({ create: { width, height, channels: 3, background } })
    .composite([{ input: image, top: 0, left: 0 }, { input: label, top: height - band, left: 0 }]).png().toBuffer();
}

export function seriesPrompt(prompt: string, shot: SeriesShot, english: boolean): string {
  const roles = {
    PRODUCT: "actual same-SKU product", FRONT: "actual same-SKU front", BACK: "actual same-SKU back", DETAIL: "actual same-SKU detail",
    TRY_ON: "same-SKU try-on and authorized adult model identity", MODEL: "authorized adult model identity only; ignore clothing",
    POSE: "pose only; ignore identity and clothing", STYLE: "lighting, atmosphere and palette only; ignore product, clothing, identity and text",
    LAYOUT: "layout and framing only; ignore product, clothing, identity and text",
  } as const;
  const modeled = SERIES_SHOTS.find((definition) => definition.id === shot.shotId)?.model === true;
  const humanPhotography = modeled
    ? english
      ? "Photograph the adult model as a real person in commercial fashion photography. Keep natural facial proportions, subtle left-right asymmetry, believable expression and relaxed posture. Preserve true skin tone, fine natural skin texture and small facial hairs without beauty-filter smoothing or exaggerated pore sharpening. Use physically plausible hands, contact shadows, fabric tension and folds. Let directional natural or studio light shape the face with realistic lens perspective and depth of field. Avoid waxy or plastic skin, doll-like symmetry, oversized eyes, CGI, 3D rendering and illustration."
      : "将成人模特拍成真实商业时装摄影中的真人。保持自然五官比例、轻微左右不对称、可信的表情和放松姿态。保留真实肤色、细腻自然的皮肤纹理与少量面部绒毛，不使用磨皮美颜，也不把毛孔过度锐化。手部结构、身体接触阴影、衣料受力和褶皱应符合真实摄影。用方向明确的自然光或棚拍光塑造面部，呈现真实镜头透视和景深。避免蜡感或塑料皮肤、娃娃般对称、夸张大眼、CGI、3D 渲染和插画质感。"
    : undefined;
  const annotationInstruction = shot.shotId === "structure" && shot.annotations.length > 0
    ? english
      ? `Use these exact user-supplied visible-structure labels only: ${shot.annotations.map((entry) => entry.label).join(", ")}. Place each as a short label in clear whitespace with a fine leader line to the matching visible garment feature. Add no material, size, quality, or purchase claims.`
      : `只使用用户提供的以下可见结构短标签：${shot.annotations.map((entry) => entry.label).join("、")}。将每个标签简短放在留白处，并用细引线连接到同款商品中对应的可见部位。不要添加材质、尺码、质量或购买承诺。`
    : undefined;
  return [
    ...shot.inputs.map((entry, index) => `Image ${index + 1}: ${roles[entry.role]}.`),
    english ? "Match the actual product exactly. Preserve color, silhouette, labels, logos and all visible construction. Use the actual product images to resolve conflicts. Use adults only. Do not add or redraw any product features, promotional copy, claims, reviews, or captions."
      : "准确保留同款商品的底色、轮廓、比例、标识和已见结构。与参考图冲突时以商品真值为准。画面仅使用成人模特。禁止新增或重画商品结构、宣传文案、卖点、评价或字幕。",
    !shot.inputs.some((entry) => entry.role === "TRY_ON" || entry.role === "MODEL")
      ? english ? "If the composition requires a person, use a generic adult model." : "若构图需要人物，使用通用成人模特。"
      : english ? "Preserve the authorized adult model identity for every modeled view." : "所有上身视图使用同一位获准参考的成人模特。",
    humanPhotography,
    annotationInstruction,
    prompt.trim(),
  ].join("\n");
}

function svg(width: number, height: number, body: string): Buffer {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`);
}

function escapeSvg(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
