import type { LibraryFilters, LibraryItem } from "../../api/adapters/library";
import { fetchLibraryForScan } from "../../api/hooks/useLibrary";
import type { ScanBatch, ScanReply } from "./duplicateScan.worker";
import { findDuplicateGroups, type DuplicateGroup } from "./duplicateImages";

/** 缩略图读取失败仍能通过已有的内容 hash 确认完全相同的副本。 */
export interface ScanResult {
  total: number;
  failed: number;
  groups: DuplicateGroup[];
}

async function readImage(item: LibraryItem, signal: AbortSignal) {
  try {
    const response = await fetch(item.thumbnailUrl, { signal });
    if (response.ok) return await response.blob();
  } catch {
    signal.throwIfAborted();
  }
  return null;
}

/** 自动遍历当前筛选范围，缩略图在本机解码和比对。关闭弹窗会取消请求和后台计算。 */
export async function scanLibrary(filters: LibraryFilters, signal: AbortSignal, progress: (percent: number) => void): Promise<ScanResult> {
  const items = await fetchLibraryForScan(filters, signal);
  signal.throwIfAborted();
  const sources = [...new Map(items.map((item) => [item.hash || item.id, item]))];
  if (sources.length < 2) return { total: items.length, failed: 0, groups: findDuplicateGroups(items, new Map()) };

  const worker = new Worker(new URL("./duplicateScan.worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise<ScanResult>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      worker.onerror = () => reject(new Error("无法启动图片比对，请重新扫描。"));
      worker.onmessageerror = () => reject(new Error("无法读取比对结果，请重新扫描。"));
      let index = 0;
      const next = async () => {
        const batch = sources.slice(index, index + 6);
        const images = await Promise.all(batch.map(async ([key, item]) => ({ key, blob: await readImage(item, signal) })));
        signal.throwIfAborted();
        index += batch.length;
        worker.postMessage({ images, finish: index === sources.length ? items : undefined } satisfies ScanBatch);
      };
      worker.onmessage = ({ data }: MessageEvent<ScanReply & { error?: string }>) => {
        if (data.error) reject(new Error(data.error));
        else if (data.groups) resolve({ total: items.length, failed: data.failed, groups: data.groups });
        else {
          progress(Math.floor(index / sources.length * 100));
          void next().catch(reject);
        }
      };
      void next().catch(reject);
    });
  } finally {
    worker.terminate();
  }
}
