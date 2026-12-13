import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { GalleryView } from "@ecomgen/contracts";
import { api, unwrap } from "../client";
import { qk } from "../queryKeys";

export function useGalleryAlbums(modelId?: string) {
  return useQuery({
    queryKey: [...qk.galleryAlbums, modelId],
    queryFn: () => unwrap(api.GET("/gallery/albums", { params: { query: { modelId } } })),
  });
}

export function useGalleryImages(projectId: string, filters: { modelId?: string; view?: GalleryView; q?: string }) {
  return useInfiniteQuery({
    queryKey: [...qk.galleryImages(projectId), filters],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => unwrap(api.GET("/gallery/albums/{projectId}/images", {
      params: { path: { projectId }, query: { ...filters, cursor: pageParam } },
    })),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
