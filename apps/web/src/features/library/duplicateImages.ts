import type { LibraryItem } from "../../api/adapters/library";

/** 缩略图等比信息单独保留，采样数据为缩放后的 RGBA。 */
export interface ImageSample {
  aspect: number;
  pixels: Uint8ClampedArray;
}

/** 第一张为建议保留项。每个来源只属于一个组。 */
export interface DuplicateGroup {
  items: LibraryItem[];
  exact: boolean;
}

function similar(a: ImageSample, b: ImageSample) {
  if (Math.abs(Math.log(a.aspect / b.aspect)) > 0.025) return false;
  // 除整体误差外单独限制色差和局部变化，避开白底图中只变了商品颜色或局部标识的情况。
  const count = a.pixels.length / 4;
  const maxError = count * 3 * 9 ** 2;
  const maxChroma = count * 3 * 6 ** 2;
  let error = 0;
  let chroma = 0;
  for (let i = 0; i < a.pixels.length; i += 4) {
    const r = a.pixels[i]! - b.pixels[i]!;
    const g = a.pixels[i + 1]! - b.pixels[i + 1]!;
    const blue = a.pixels[i + 2]! - b.pixels[i + 2]!;
    const alpha = a.pixels[i + 3]! - b.pixels[i + 3]!;
    const local = r * r + g * g + blue * blue + 3 * alpha * alpha;
    error += local;
    chroma += (r - g) ** 2 + (g - blue) ** 2 + (blue - r) ** 2;
    if (local > 3 * 70 ** 2 || error > maxError || chroma > maxChroma) return false;
  }
  return true;
}

function area(item: LibraryItem) {
  return (item.width ?? 0) * (item.height ?? 0);
}

/** 同一内容只比对一次。新图须与组内每种内容均相似，防止连续近似把差异明显的两端并到一起。 */
export function findDuplicateGroups(items: LibraryItem[], samples: Map<string, ImageSample>): DuplicateGroup[] {
  const byContent = new Map<string, LibraryItem[]>();
  for (const item of [...items].sort((a, b) => area(b) - area(a) || b.createdAt.localeCompare(a.createdAt))) {
    const key = item.hash || item.id;
    const copies = byContent.get(key);
    if (copies) copies.push(item);
    else byContent.set(key, [item]);
  }
  const groups: { items: LibraryItem[]; samples: ImageSample[] }[] = [];
  for (const [key, copies] of byContent) {
    const sample = samples.get(key);
    const group = sample && groups.find((candidate) =>
      candidate.samples.length > 0 && candidate.samples.every((other) => similar(sample, other)),
    );
    if (sample && group) {
      group.items.push(...copies);
      group.samples.push(sample);
    } else if (sample || copies.length > 1) {
      groups.push({ items: copies, samples: sample ? [sample] : [] });
    }
  }
  return groups.filter((group) => group.items.length > 1)
    .map((group) => ({ items: group.items, exact: group.samples.length <= 1 }))
    .sort((a, b) => Number(b.exact) - Number(a.exact));
}

/** 默认只选同一内容的额外副本，保留每种不同画面。 */
export function exactCopies(groups: DuplicateGroup[]) {
  const seen = new Set<string>();
  const selected = new Set<string>();
  for (const { items } of groups) {
    for (const item of items) {
      if (item.hash && seen.has(item.hash)) selected.add(item.id);
      seen.add(item.hash);
    }
  }
  return selected;
}
