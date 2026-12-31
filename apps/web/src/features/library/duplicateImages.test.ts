import { expect, it } from "vitest";
import { LIBRARY_ITEM_FIXTURE } from "../../test/msw/handlers";
import { exactCopies, findDuplicateGroups } from "./duplicateImages";

function item(id: string, hash = id, width = 640) {
  return { ...LIBRARY_ITEM_FIXTURE, id, hash, width, height: width };
}

function sample(r: number, g = r, b = r) {
  return { aspect: 1, pixels: new Uint8ClampedArray([r, g, b, 255]) };
}

it("分辨率优先，同图仅预选多余副本，缩放或压缩后相似的不同文件默认保留", () => {
  const items = [item("small"), item("copy", "original", 960), item("original", "original", 960), item("different-color")];
  const groups = findDuplicateGroups(items, new Map([
    ["small", sample(140)], ["original", sample(138)], ["different-color", sample(140, 60, 80)],
  ]));
  expect(groups).toEqual([{ exact: false, items: [items[1], items[2], items[0]] }]);
  expect([...exactCopies(groups)]).toEqual(["original"]);
});

it("缩略图缺失仍能识别跨项目同图，重名、空 hash 以及未匹配的来源不预选", () => {
  const keep = { ...item("1", "same"), createdAt: "2026-08-02T00:00:00.000Z" };
  const copy = { ...item("2", "same"), projectId: "other" };
  const groups = findDuplicateGroups([copy, keep, item("3"), item("4", ""), item("5", "")], new Map());
  expect(groups).toEqual([{ exact: true, items: [keep, copy] }]);
  expect([...exactCopies(groups)]).toEqual([copy.id]);
});

it("连续相似不得把端点差异明显的图片归到同一组", () => {
  const items = [item("middle"), item("light"), item("dark")];
  const groups = findDuplicateGroups(items, new Map([
    ["middle", sample(120)], ["light", sample(128)], ["dark", sample(112)],
  ]));
  expect(groups).toHaveLength(1);
  expect(groups[0]?.items).toHaveLength(2);
  expect(exactCopies(groups).size).toBe(0);
});
