import { GalleryView } from "@ecomgen/contracts";
import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { ApiContext } from "../context.js";
import { missing } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { parameter } from "../input-normalizers.js";

const ModelQuery = Type.Object({ modelId: Type.Optional(Type.String({ format: "uuid" })) });
const ImagesQuery = Type.Composite([ModelQuery, Type.Object({
  view: Type.Optional(GalleryView),
  q: Type.Optional(Type.String({ maxLength: 100 })),
  cursor: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}T[0-9:.]+Z\\|[a-f0-9-]{36}$" })),
  limit: Type.Optional(Type.String({ pattern: "^(?:[1-9][0-9]?|100)$" })),
})]);

export function registerGalleryRoutes(app: FastifyInstance, { repository }: ApiContext): void {
  app.get("/api/v1/gallery/albums", async (request) => {
    const { modelId } = parseBody(ModelQuery, request.query, { pathPrefix: "query" });
    return repository.listGalleryAlbums(modelId);
  });
  app.get("/api/v1/gallery/albums/:projectId/images", async (request) => {
    const projectId = parameter(request, "projectId");
    const query = parseBody(ImagesQuery, request.query, { pathPrefix: "query" });
    const page = repository.listGalleryImages(projectId, { ...query, q: query.q?.trim(), limit: Number(query.limit ?? 24) });
    if (!page) missing("gallery album", projectId);
    return page;
  });
}
