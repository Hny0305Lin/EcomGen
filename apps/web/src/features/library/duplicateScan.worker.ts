import type { LibraryItem } from "../../api/adapters/library";
import { findDuplicateGroups, type DuplicateGroup, type ImageSample } from "./duplicateImages";

/** 图片请求由页面发起，以便浏览器版的服务工作线程把文件请求交给当前窗口。 */
export interface ScanBatch {
  images: { key: string; blob: Blob | null }[];
  finish?: LibraryItem[];
}

/** 每批完成后再读下一批，避免给大库积压图片数据。 */
export interface ScanReply {
  failed: number;
  groups?: DuplicateGroup[];
}

const samples = new Map<string, ImageSample>();
const size = 32;
const context = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
let failed = 0;

self.onmessage = async ({ data: { images, finish } }: MessageEvent<ScanBatch>) => {
  try {
    if (!context) throw new Error("无法读取图片像素");
    context.imageSmoothingQuality = "high";
    for (const { key, blob } of images) {
      const bitmap = blob && await createImageBitmap(blob).catch(() => null);
      if (!bitmap) {
        failed++;
        continue;
      }
      try {
        context.clearRect(0, 0, size, size);
        context.drawImage(bitmap, 0, 0, size, size);
        samples.set(key, { aspect: bitmap.width / bitmap.height, pixels: context.getImageData(0, 0, size, size).data });
      } finally {
        bitmap.close();
      }
    }
    self.postMessage({ failed, groups: finish && findDuplicateGroups(finish, samples) } satisfies ScanReply);
  } catch (error) {
    // 异步处理中的失败需要传回页面，由页面显示重试入口。
    self.postMessage({ error: error instanceof Error ? error.message : "图片比对失败" });
  }
};
