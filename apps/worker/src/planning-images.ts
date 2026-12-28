import sharp from "sharp";
import type { PlannerInput } from "@ecomgen/agent";

type Images = NonNullable<PlannerInput["referenceImages"]>;
type Attachments = NonNullable<PlannerInput["visionAttachments"]>;

/** 超过推理模型单次容量时按行拼版，保留原图指代和角色。生图阶段仍按指代读取单张原图。 */
export async function packPlanningImages(images: Images, metadata: Attachments, limit: number) {
  if (limit < 1 || images.length !== metadata.length) throw new Error("自动推理图片数量或模型输入上限无效");
  if (images.length <= limit) return { referenceImages: images, visionAttachments: metadata };

  const referenceImages: Images = [];
  const visionAttachments: Attachments = [];
  let start = 0;
  for (let page = 1; page <= limit; page++) {
    const count = Math.ceil((images.length - start) / (limit - page + 1));
    const group = images.slice(start, start + count);
    if (count === 1) {
      referenceImages.push(group[0]!);
      visionAttachments.push({ ...metadata[start]!, attachmentIndex: page });
    } else {
      const columns = Math.ceil(Math.sqrt(count));
      const rows = Math.ceil(count / columns);
      const cell = Math.min(768, Math.floor(2048 / columns));
      const tiles = await Promise.all(group.map(async (image, i) => {
        const left = (i % columns) * cell;
        const top = Math.floor(i / columns) * cell;
        const input = await sharp(Buffer.from(image.data, "base64")).rotate()
          .resize(cell - 6, cell - 6, { fit: "contain", background: "#ffffff" }).png().toBuffer();
        return { input, top: top + 3, left: left + 3 };
      }));
      const pageImage = await sharp({ create: { width: columns * cell, height: rows * cell, channels: 3, background: "#cccccc" } })
        .composite(tiles).jpeg({ quality: 88 }).toBuffer();
      referenceImages.push({ type: "image", mimeType: "image/jpeg", data: pageImage.toString("base64") });
      group.forEach((_, i) => visionAttachments.push({ ...metadata[start + i]!, attachmentIndex: page,
        tile: { row: Math.floor(i / columns) + 1, column: i % columns + 1, rows, columns },
      }));
    }
    start += count;
  }
  return { referenceImages, visionAttachments };
}
