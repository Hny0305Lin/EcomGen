import { createHash } from "node:crypto";
import { MAX_GENERATION_REFERENCE_IMAGES, MAX_PRODUCT_IMAGE_ASSETS, MAX_PROJECT_IMAGE_ASSETS } from "@ecomgen/contracts";

export interface VisualAssetRecord {
  id: string;
  role: string;
  mimeType: string;
  createdAt: string;
  name?: string;
}

export interface GenerationAssetSelection {
  mode: string;
  referencedAssets: string[];
}

/** 限制商品图和参考图的合计数量，同一候选的重试沿用同一抽样种子。 */
export interface GenerationAssetSampling {
  maxImages: number;
  seed: string;
}

/** 规划和文案共用的稳定视觉输入：商品真值优先，其次是参考素材。 */
export function selectVisionAssets<T extends VisualAssetRecord>(assets: T[]): T[] {
  const images = assets
    .filter((asset) => asset.mimeType.startsWith("image/"))
    .slice()
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  const products = images.filter((asset) => asset.role === "PRODUCT_TRUTH").slice(0, MAX_PRODUCT_IMAGE_ASSETS);
  return [
    ...products,
    ...images.filter((asset) => asset.role !== "PRODUCT_TRUTH").slice(0, MAX_PROJECT_IMAGE_ASSETS - products.length),
  ];
}

/** 按分镜取图；有抽样配置时从项目图片中随机选满容量，并保留商品与参考两类输入。 */
export function selectGenerationAssets<T extends VisualAssetRecord>(assets: T[], selection: GenerationAssetSelection, sampling?: GenerationAssetSampling): T[] {
  const images = assets.filter((asset) => asset.mimeType.startsWith("image/"));
  if (sampling) return sampleGenerationAssets(images, sampling);
  const byId = new Map(images.map((asset) => [asset.id, asset]));
  const selected: T[] = [];
  const seen = new Set<string>();
  for (const id of selection.referencedAssets) {
    const asset = byId.get(id);
    if (asset && !seen.has(asset.id)) {
      seen.add(asset.id);
      selected.push(asset);
    }
  }
  const products = selected.filter((asset) => asset.role === "PRODUCT_TRUTH");
  const references = selected.filter((asset) => asset.role !== "PRODUCT_TRUTH").slice(0, MAX_GENERATION_REFERENCE_IMAGES);
  if (selection.mode === "PIXEL_PROTECTED") {
    const allProducts = images.filter((asset) => asset.role === "PRODUCT_TRUTH").slice(0, MAX_PRODUCT_IMAGE_ASSETS);
    return [...allProducts, ...references];
  }
  return [...products, ...references];
}

function sampleGenerationAssets<T extends VisualAssetRecord>(images: T[], { maxImages, seed }: GenerationAssetSampling): T[] {
  if (maxImages < 1) throw new Error("CAPABILITY_UNSUPPORTED: 所选生图模型不支持产品图输入");
  // 用任务候选的稳定键打乱，防止重试在同一 Idempotency-Key 下提交另一组图片。
  const ranked = [...new Map(images.map((asset) => [asset.id, asset])).values()]
    .map((asset) => ({ asset, rank: createHash("sha256").update(JSON.stringify([seed, asset.id])).digest("hex") }))
    .sort((left, right) => left.rank.localeCompare(right.rank) || left.asset.id.localeCompare(right.asset.id))
    .map(({ asset }) => asset);
  const product = ranked.find((asset) => asset.role === "PRODUCT_TRUTH");
  if (!product) throw new Error("MISSING_REQUIRED_ASSET: 生图至少需要一张仍可用的产品图");
  const reference = ranked.find((asset) => asset.role !== "PRODUCT_TRUTH");
  const selected = new Set([product.id]);
  if (reference && maxImages > 1) selected.add(reference.id);
  for (const asset of ranked) {
    if (selected.size >= maxImages) break;
    selected.add(asset.id);
  }
  const inputs = ranked.filter((asset) => selected.has(asset.id));
  return [...inputs.filter((asset) => asset.role === "PRODUCT_TRUTH"), ...inputs.filter((asset) => asset.role !== "PRODUCT_TRUTH")];
}

/** 像素保护必须有真实商品图作为图像模型输入，参考图不能替代商品真值。 */
export function assertPixelProtectedInputs<T extends VisualAssetRecord>(assets: T[]): void {
  if (!assets.some((asset) => asset.role === "PRODUCT_TRUTH")) {
    throw new Error("PIXEL_PROTECTED generation requires at least one PRODUCT_TRUTH image input");
  }
}

/**
 * 为图片素材生成进入模型上下文的稳定短指代（P1/P2、R1/R2）。
 * 真实素材 ID 是数据库主键，对模型无语义且会被照抄进提示词；
 * 指代由角色 + 确定性排序（createdAt、id）派生，规划和生成两侧各自推导即天然一致。
 */
export function assignImageHandles<T extends VisualAssetRecord>(assets: T[]): Map<string, string> {
  const images = assets
    .filter((asset) => asset.mimeType.startsWith("image/"))
    .slice()
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  const handles = new Map<string, string>();
  let productIndex = 0;
  let referenceIndex = 0;
  for (const asset of images) {
    if (asset.role === "PRODUCT_TRUTH") {
      productIndex += 1;
      handles.set(asset.id, `P${productIndex}`);
    } else {
      referenceIndex += 1;
      handles.set(asset.id, `R${referenceIndex}`);
    }
  }
  return handles;
}

export function imageHandle(handles: Map<string, string>, assetId: string): string {
  const handle = handles.get(assetId);
  if (!handle) throw new Error(`Image handle is missing for asset: ${assetId}`);
  return handle;
}

/** 按 Provider 实际收到的顺序声明每张图的角色和指代，让提示词里的 P1/R1 引用可解析，避免参考素材被误认作商品。 */
export function withGenerationAssetRoles<T extends VisualAssetRecord>(prompt: string, assets: T[], handles?: Map<string, string>, markUnavailableHandles = false): string {
  const finalPrompt = prompt.trim();
  if (assets.length === 0) return finalPrompt;
  const roles = assets.map((asset, index) => {
    const handle = handles?.get(asset.id);
    return `- Image ${index + 1}${handle ? ` (${handle})` : ""}: ${generationRoleInstruction(asset.role)}`;
  });
  const attachedHandles = new Set(assets.map((asset) => handles?.get(asset.id)));
  const unavailableHandles = markUnavailableHandles && handles
    ? [...new Set(finalPrompt.match(/\b[PR]\d+\b/g) ?? [])].filter((handle) => !attachedHandles.has(handle))
    : [];
  return [
    "Input image roles (follow strictly):",
    ...roles,
    "Never use a non-product reference as the product or merge it into the product identity.",
    ...(unavailableHandles.length ? [`Image handles ${unavailableHandles.join(", ")} mentioned below are not attached. Ignore those unavailable image references. Use the attached PRODUCT TRUTH images for product identity and the attached reference images only for their stated roles.`] : []),
    "",
    finalPrompt,
  ].join("\n");
}

export function visionAttachmentMetadata<T extends VisualAssetRecord>(assets: T[], handles: Map<string, string>): Array<{ attachmentIndex: number; handle: string; role: string; name: string; mimeType: string }> {
  return assets.map((asset, index) => ({ attachmentIndex: index + 1, handle: imageHandle(handles, asset.id), role: asset.role, name: asset.name ?? asset.id, mimeType: asset.mimeType }));
}

function generationRoleInstruction(role: string): string {
  if (role === "PRODUCT_TRUTH") return "PRODUCT TRUTH. This is the actual product; preserve its visible shape, proportions, colors, materials, labels, logos, and details.";
  if (role === "PACKAGING") return "PACKAGING REFERENCE ONLY. Use only visible packaging and label details when requested; do not replace the product.";
  if (role === "LAYOUT_REFERENCE") return "LAYOUT REFERENCE ONLY. Adapt composition, placement, panel structure and visual hierarchy as directed. Do not copy products, branding, claims, or text.";
  return "STYLE REFERENCE ONLY. Adapt palette, lighting, composition, texture, atmosphere and the requested typography or callout style. Do not copy products, branding, claims, or text.";
}
