import { MAX_PRODUCT_IMAGE_ASSETS, MAX_PROJECT_IMAGE_ASSETS } from "./limits.js";
import type { Static } from "@sinclair/typebox";

export * from "./enums.js";
export * from "./markets.js";
export * from "./image-model-params.js";
export * from "./ref.js";
export * from "./limits.js";
export * from "./segmentation.js";
export * from "./edit-operations.js";
export * from "./image-model-capabilities.js";
export * from "./draft-references.js";
export * from "./draft-palettes.js";
import type { AssetRole, ImageAspectRatio, ImageResolution, UserAssetKind } from "./enums.js";

// IMAGE_RESOLUTIONS 与 ImageResolution 枚举同源，定义在 enums.ts 并经顶部 `export *` 导出。
export const IMAGE_ASPECT_RATIOS = ["AUTO", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;
export const MAX_CANDIDATES_PER_TYPE = 4;

/** 项目素材共用总额度，SKU 专用图和非图片文件不参与计数。 */
export function projectImageCapacity(assets: readonly { role: string; mimeType: string; purpose?: string }[]) {
  const images = assets.filter((asset) => asset.purpose !== "SKU" && asset.mimeType.startsWith("image/"));
  const products = images.filter((asset) => asset.role === "PRODUCT_TRUTH").length;
  const remaining = Math.max(0, MAX_PROJECT_IMAGE_ASSETS - images.length);
  return {
    total: images.length, products, references: images.length - products,
    PRODUCT: Math.max(0, Math.min(MAX_PRODUCT_IMAGE_ASSETS - products, remaining)),
    REFERENCE: remaining,
  };
}

/** 包装素材只用于包装细节，不能当作风格或构图来源。 */
export function isStyleReference(asset: { role: string }): boolean {
  return asset.role === "STYLE_REFERENCE" || asset.role === "LAYOUT_REFERENCE";
}

export const MAX_GENERATION_REFERENCE_IMAGES = 4;
export const MAX_REQUESTED_SUITE_SHOTS = 12;
export const MIN_TARGET_IMAGE_COUNT = 1;
export const DEFAULT_TARGET_IMAGE_COUNT = 6;
export const DEFAULT_IMAGE_RESOLUTION = "1K" as const;
export const DEFAULT_IMAGE_ASPECT_RATIO = "AUTO" as const;
export const DEFAULT_CANDIDATES_PER_TYPE = 1;

// resolveImageSize 与按模型分流的 resolveOpenAiImageSize 同主题，实现移至 image-model-params.ts 并经顶部 `export *` 导出。

export function userAssetKindForRole(role: Static<typeof AssetRole>): Static<typeof UserAssetKind> {
  return role === "PRODUCT_TRUTH" ? "PRODUCT" : "REFERENCE";
}

export function roleForUserAssetKind(kind: Static<typeof UserAssetKind>): Static<typeof AssetRole> {
  return kind === "PRODUCT" ? "PRODUCT_TRUTH" : "STYLE_REFERENCE";
}

export * from "./legacy-schemas.js";

export * from "./api-schemas.js";
export * from "./api-requests.js";
export * from "./reference-series.js";
export * from "./dress-form.js";
export * from "./gallery-schemas.js";
export * from "./model-schemas.js";
export * from "./pod-schemas.js";
export * from "./pattern-draft-schemas.js";
export * from "./pod-print-specs.js";
export * from "./pod-repeat.js";
export * from "./pod-tileability.js";
export * from "./api-registry.js";
export * from "./sku-batch.js";
export * from "./suite-validation.js";
