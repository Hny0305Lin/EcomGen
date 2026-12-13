import { Type, type Static } from "@sinclair/typebox";
import { schemaRef } from "./ref.js";

export const GALLERY_VIEW_LABELS = {
  MODEL: "模特上身",
  MANNEQUIN: "人台展示",
  ANGLES: "角度展示",
  DETAIL: "局部细节",
  OTHER: "其他展示",
} as const;

export const GalleryView = Type.Union(Object.keys(GALLERY_VIEW_LABELS).map((view) => Type.Literal(view as keyof typeof GALLERY_VIEW_LABELS)), { $id: "#/components/schemas/GalleryView" });
export type GalleryView = Static<typeof GalleryView>;

const Id = Type.String({ format: "uuid" });
const NullableId = Type.Union([Id, Type.Null()]);
const NullableText = Type.Union([Type.String(), Type.Null()]);
const ImageRef = Type.Object({ id: Id, hash: Type.String() });

export const GalleryAlbumList = Type.Object({ items: Type.Array(Type.Object({
  projectId: Id,
  name: Type.String(),
  category: NullableText,
  cover: ImageRef,
  imageCount: Type.Integer(),
})) }, { $id: "#/components/schemas/GalleryAlbumList" });
export type GalleryAlbumList = Static<typeof GalleryAlbumList>;

export const GalleryImagePage = Type.Object({
  total: Type.Integer(),
  nextCursor: NullableText,
  productAssets: Type.Array(Type.Composite([ImageRef, Type.Object({ name: Type.String() })])),
  items: Type.Array(Type.Composite([ImageRef, Type.Object({
    projectId: Id,
    storyboardItemId: Id,
    jobId: Id,
    generationBatchId: NullableText,
    parentOutputId: NullableId,
    rootOutputId: NullableId,
    title: Type.String(),
    view: schemaRef(GalleryView),
    tags: Type.Array(Type.String()),
    model: Type.Union([Type.Object({ id: Id, name: NullableText, available: Type.Boolean() }), Type.Null()]),
    inputs: Type.Array(Type.Object({ id: Id, name: NullableText, role: NullableText, hash: NullableText, available: Type.Boolean() })),
    inputSource: Type.Union([Type.Literal("EXECUTED"), Type.Literal("STORYBOARD"), Type.Literal("UNKNOWN")]),
    createdAt: Type.String({ format: "date-time" }),
    width: Type.Union([Type.Integer(), Type.Null()]),
    height: Type.Union([Type.Integer(), Type.Null()]),
  })])),
}, { $id: "#/components/schemas/GalleryImagePage" });
export type GalleryImagePage = Static<typeof GalleryImagePage>;
