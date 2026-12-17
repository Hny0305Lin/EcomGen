import { describe, expect, it } from "vitest";
import { assertPixelProtectedInputs, assignImageHandles, selectGenerationAssets, selectVisionAssets, withGenerationAssetRoles } from "./visual-assets.js";

function asset(id: string, role: string, createdAt: string) {
  return { id, role, mimeType: "image/png", createdAt };
}

describe("visual asset selection", () => {
  it("selects at most six product and six reference images in stable order", () => {
    const assets = [
      ...Array.from({ length: 7 }, (_, index) => asset(`product-${index + 1}`, "PRODUCT_TRUTH", `2026-01-01T00:00:0${index}Z`)),
      ...Array.from({ length: 7 }, (_, index) => asset(`reference-${index + 1}`, "STYLE_REFERENCE", `2026-01-02T00:00:0${index}Z`)),
    ];
    expect(selectVisionAssets(assets).map((item) => item.id)).toEqual([
      "product-1", "product-2", "product-3", "product-4", "product-5", "product-6",
      "reference-1", "reference-2", "reference-3", "reference-4", "reference-5", "reference-6",
    ]);
  });

  it("uses only storyboard references for creative generation and caps non-product references", () => {
    const assets = [asset("product-1", "PRODUCT_TRUTH", "2026-01-01"), ...Array.from({ length: 5 }, (_, index) => asset(`reference-${index + 1}`, "STYLE_REFERENCE", `2026-01-0${index + 2}`))];
    expect(selectGenerationAssets(assets, { mode: "CREATIVE", referencedAssets: ["product-1", "reference-1", "reference-2", "reference-3", "reference-4", "reference-5"] }).map((item) => item.id)).toEqual([
      "product-1", "reference-1", "reference-2", "reference-3", "reference-4",
    ]);
  });

  it("keeps all product truth images for pixel-protected generation", () => {
    const assets = [asset("product-1", "PRODUCT_TRUTH", "2026-01-01"), asset("product-2", "PRODUCT_TRUTH", "2026-01-02"), asset("style", "STYLE_REFERENCE", "2026-01-03")];
    expect(selectGenerationAssets(assets, { mode: "PIXEL_PROTECTED", referencedAssets: ["style"] }).map((item) => item.id)).toEqual(["product-1", "product-2", "style"]);
  });

  it("Seedream 抽样先保留产品图和参考图，再用候选任务的随机顺序补足四张", () => {
    const assets = [
      ...Array.from({ length: 7 }, (_, index) => asset(`product-${index + 1}`, "PRODUCT_TRUTH", `2026-01-${String(index + 1).padStart(2, "0")}`)),
      ...Array.from({ length: 6 }, (_, index) => asset(`reference-${index + 1}`, index % 2 ? "LAYOUT_REFERENCE" : "STYLE_REFERENCE", `2026-02-${String(index + 1).padStart(2, "0")}`)),
    ];
    const selection = { mode: "CREATIVE", referencedAssets: ["product-1", "reference-1"] };
    const sampling = { maxImages: 4, seed: "candidate-1" };
    const selected = selectGenerationAssets(assets, selection, sampling);

    expect(selected).toHaveLength(4);
    expect(selected.every((item) => item.role === "PRODUCT_TRUTH")).toBe(false);
    expect(selected.some((item) => item.role === "PRODUCT_TRUTH")).toBe(true);
    expect(selectGenerationAssets(assets, selection, sampling)).toEqual(selected);
    expect(selectGenerationAssets(assets, selection, { ...sampling, maxImages: 6 })).toHaveLength(6);
  });

  it("每个候选独立抽样，尊重较低上限并去掉重复素材", () => {
    const products = Array.from({ length: 5 }, (_, index) => asset("product-" + (index + 1), "PRODUCT_TRUTH", "2026-01-" + String(index + 1).padStart(2, "0")));
    const references = Array.from({ length: 5 }, (_, index) => asset("reference-" + (index + 1), "STYLE_REFERENCE", "2026-02-" + String(index + 1).padStart(2, "0")));
    const allAssets = [...products, ...references, products[0]!, references[0]!];
    const selection = { mode: "PIXEL_PROTECTED", referencedAssets: ["product-1", "reference-1"] };
    const candidateSelections = Array.from({ length: 8 }, (_, index) => selectGenerationAssets(allAssets, selection, { maxImages: 2, seed: "candidate-" + (index + 1) }));

    expect(candidateSelections.every((selected) => selected.length === 2)).toBe(true);
    expect(candidateSelections.every((selected) => selected.filter((item) => item.role === "PRODUCT_TRUTH").length === 1)).toBe(true);
    expect(candidateSelections.every((selected) => selected.some((item) => item.role === "STYLE_REFERENCE"))).toBe(true);
    expect(candidateSelections.every((selected) => new Set(selected.map((item) => item.id)).size === selected.length)).toBe(true);
    expect(new Set(candidateSelections.map((selected) => selected.map((item) => item.id).join(","))).size).toBeGreaterThan(1);
  });

  it("没有参考图时用随机顺序补齐四张商品图，并强制保留商品真值", () => {
    const assets = Array.from({ length: 6 }, (_, index) => asset(`product-${index + 1}`, "PRODUCT_TRUTH", `2026-01-${String(index + 1).padStart(2, "0")}`));
    const selected = selectGenerationAssets(assets, { mode: "CREATIVE", referencedAssets: [] }, { maxImages: 4, seed: "product-only" });

    expect(selected).toHaveLength(4);
    expect(selected.every((item) => item.role === "PRODUCT_TRUTH")).toBe(true);
    expect(() => selectGenerationAssets([asset("reference-only", "STYLE_REFERENCE", "2026-01-01")], { mode: "CREATIVE", referencedAssets: [] }, { maxImages: 4, seed: "missing-product" }))
      .toThrow("MISSING_REQUIRED_ASSET");
  });

  it("rejects pixel-protected generation when its inputs contain no product truth", () => {
    expect(() => assertPixelProtectedInputs([asset("style", "STYLE_REFERENCE", "2026-01-01")])).toThrow("PRODUCT_TRUTH");
  });

  it("derives stable P/R handles from role and deterministic order", () => {
    const assets = [
      asset("style-late", "STYLE_REFERENCE", "2026-01-03"),
      asset("product-b", "PRODUCT_TRUTH", "2026-01-02"),
      asset("product-a", "PRODUCT_TRUTH", "2026-01-01"),
      asset("file.txt", "PRODUCT_TRUTH", "2026-01-04"),
    ];
    (assets[3] as ReturnType<typeof asset>).mimeType = "text/plain";
    expect(Object.fromEntries(assignImageHandles(assets))).toEqual({
      "product-a": "P1",
      "product-b": "P2",
      "style-late": "R1",
    });
  });

  it("adds the actual input order and role semantics to the generation prompt", () => {
    const assets = [
      asset("product", "PRODUCT_TRUTH", "2026-01-01"),
      asset("layout", "LAYOUT_REFERENCE", "2026-01-02"),
      asset("style", "STYLE_REFERENCE", "2026-01-03"),
    ];
    const prompt = withGenerationAssetRoles("Create a hero image.", assets, assignImageHandles(assets));
    expect(prompt).toContain("Image 1 (P1): PRODUCT TRUTH");
    expect(prompt).toContain("Image 2 (R1): LAYOUT REFERENCE ONLY");
    expect(prompt).toContain("Image 3 (R2): STYLE REFERENCE ONLY");
    expect(prompt).toContain("Never use a non-product reference as the product");
    expect(prompt.endsWith("Create a hero image.")).toBe(true);
  });

  it("未抽中的规划图在发送 Prompt 时标记为不可用", () => {
    const allAssets = [
      asset("product-1", "PRODUCT_TRUTH", "2026-01-01"),
      asset("product-2", "PRODUCT_TRUTH", "2026-01-02"),
      asset("reference-1", "STYLE_REFERENCE", "2026-01-03"),
      asset("reference-2", "STYLE_REFERENCE", "2026-01-04"),
    ];
    const selected = [allAssets[1]!, allAssets[3]!];
    const prompt = withGenerationAssetRoles("Follow P1 and R1 for style.", selected, assignImageHandles(allAssets), true);

    expect(prompt).toContain("Image handles P1, R1 mentioned below are not attached");
    expect(prompt).toContain("Ignore those unavailable image references");
  });
});
