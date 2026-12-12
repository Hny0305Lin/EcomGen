import { describe, expect, it } from "vitest";
import { assertProjectAssetCapacity } from "./helpers.js";

function repository(roles: string[]) {
  return {
    listAssets: () => roles.map((role, index) => ({ id: `${index}`, role, mimeType: "image/png" })),
  };
}

describe("project asset limits", () => {
  it("rejects a seventh product or reference image", () => {
    expect(() => assertProjectAssetCapacity(repository(Array(6).fill("PRODUCT_TRUTH")) as never, "project", "PRODUCT_TRUTH")).toThrow("最多上传 6 张商品图");
    expect(() => assertProjectAssetCapacity(repository(Array(6).fill("STYLE_REFERENCE")) as never, "project", "STYLE_REFERENCE")).toThrow("最多上传 6 张参考图");
  });

  it("keeps the two image categories independently bounded", () => {
    expect(() => assertProjectAssetCapacity(repository([...Array(6).fill("PRODUCT_TRUTH"), ...Array(5).fill("STYLE_REFERENCE")]) as never, "project", "STYLE_REFERENCE")).not.toThrow();
  });
});
