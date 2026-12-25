import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "../schema";

import { api, unwrap } from "../client";
import { qk } from "../queryKeys";

type Batch = components["schemas"]["SkuBatchHistoryItem"];

export function useSkuBatchHistory() {
  return useQuery({
    queryKey: qk.skuBatchHistory,
    queryFn: async () => (await unwrap(api.GET("/sku-batches"))).items,
    refetchInterval: (query) =>
      query.state.data?.some((batch) => batch.status === "QUEUED" || batch.status === "RUNNING") ? 2000 : false,
  });
}

export function useDeleteSkuBatch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (batchId: string) => {
      await unwrap(api.DELETE("/sku-batches/{batchId}", { params: { path: { batchId } } }));
      return batchId;
    },
    onSuccess: (batchId) => {
      client.setQueryData<Batch[]>(
        qk.skuBatchHistory,
        (current) => current?.filter((batch) => batch.id !== batchId),
      );
      void client.invalidateQueries({ queryKey: qk.skuBatchHistory });
      void client.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}
