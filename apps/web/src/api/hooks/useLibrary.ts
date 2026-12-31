import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";

import { adaptLibraryItem, modelIdentityQuery, type LibraryFilters, type LibraryItem } from "../adapters/library";
import { adaptAsset, type UserAssetKind } from "../adapters/projectDetail";
import { api, unwrap } from "../client";
import { ApiError } from "../errors";
import { qk } from "../queryKeys";
import type { components } from "../schema.d.ts";

async function fetchLibraryPage(filters: LibraryFilters, cursor: string | null, limit: number) {
  const raw = await unwrap(api.GET("/library-assets", {
    params: {
      query: {
        includeDuplicates: filters.includeDuplicates,
        ...(filters.kind !== "ALL" ? { kind: filters.kind } : {}),
        ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
        ...(filters.projectId ? { projectId: filters.projectId } : {}),
        ...(filters.createdFrom ? { createdFrom: filters.createdFrom } : {}),
        ...(filters.createdTo ? { createdTo: filters.createdTo } : {}),
        ...modelIdentityQuery(filters.modelIdentity),
        ...(cursor ? { cursor } : {}),
        limit,
      },
    },
  }));
  return {
    items: raw.items.map(adaptLibraryItem).filter((item): item is LibraryItem => item !== null),
    nextCursor: raw.nextCursor,
    total: raw.total,
  };
}

/** 资产库分页查询：类型/关键词/来源项目/时间区间/模特身份变化即新查询；游标由服务端 (createdAt,id) 合成。 */
export function useLibraryItems(filters: LibraryFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: qk.libraryAssets(filters),
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => fetchLibraryPage(filters, pageParam, 40),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/** 查重独立遍历全部匹配页，避免把未滚动到的图片漏掉或一次性挂载到主网格。 */
export async function fetchLibraryForScan(filters: LibraryFilters, signal: AbortSignal) {
  const items = new Map<string, LibraryItem>();
  let cursor: string | null = null;
  do {
    signal.throwIfAborted();
    const page = await fetchLibraryPage({ ...filters, includeDuplicates: true }, cursor, 100);
    for (const item of page.items) items.set(item.id, item);
    cursor = page.nextCursor;
  } while (cursor);
  return [...items.values()];
}

/** 删除与撤销共用同一批条目标识，同时失效管理页和项目选择器的所有分页。 */
export function useUpdateLibraryAssets() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: components["schemas"]["UpdateLibraryAssetsInput"]) => unwrap(api.PATCH("/library-assets", { body })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: qk.library }),
  });
}

/** 从资产库复制图片进项目：服务端复制物理文件，保持项目资产自持不共享路径。 */
export function useCopyLibraryAssetToProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: qk.addProjectImage,
    mutationFn: async ({ projectId, itemId, kind }: { projectId: string; itemId: string; kind: UserAssetKind }) => {
      const raw = await unwrap(
        api.POST("/projects/{projectId}/assets/from-library", {
          params: { path: { projectId } },
          body: { itemId, kind },
        }),
      );
      const asset = adaptAsset(raw);
      if (!asset) {
        throw new ApiError({ code: "UNKNOWN", message: "复制响应无法解析", status: 0 });
      }
      return asset;
    },
    onSuccess: (_asset, { projectId }) => {
      void queryClient.invalidateQueries({ queryKey: qk.library });
      return queryClient.invalidateQueries({ queryKey: qk.project(projectId) });
    },
  });
}
