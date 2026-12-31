import { describe, expect, it } from "vitest";
import { assertProjectAssetCapacity } from "./helpers.js";

function repository(roles: string[]) {
  return {
    listAssets: () => roles.map((role, index) => ({ id: `${index}`, role, mimeType: "image/png" })),
  };
}

describe("project asset limits", () => {
  it("allows up to 15 product images and 20 total product and reference images", () => {
    expect(() => assertProjectAssetCapacity(repository(Array(14).fill("PRODUCT_TRUTH")) as never, "project", "PRODUCT_TRUTH")).not.toThrow();
    expect(() => assertProjectAssetCapacity(repository(Array(15).fill("PRODUCT_TRUTH")) as never, "project", "PRODUCT_TRUTH")).toThrow("最多上传 15 张商品图");
    expect(() => assertProjectAssetCapacity(repository([...Array(14).fill("PRODUCT_TRUTH"), ...Array(5).fill("STYLE_REFERENCE")]) as never, "project", "STYLE_REFERENCE")).not.toThrow();
    expect(() => assertProjectAssetCapacity(repository([...Array(15).fill("PRODUCT_TRUTH"), ...Array(5).fill("STYLE_REFERENCE")]) as never, "project", "STYLE_REFERENCE")).toThrow("合计最多上传 20 张");
    expect(() => assertProjectAssetCapacity(repository(Array(20).fill("STYLE_REFERENCE")) as never, "project", "STYLE_REFERENCE")).toThrow("合计最多上传 20 张");
  });
});
