import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, unwrap } from "../client";
import { qk } from "../queryKeys";

export function useDeleteOutput(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (outputId: string) => {
      await unwrap(api.DELETE("/outputs/{outputId}", { params: { path: { outputId } } }));
    },
    onSuccess: (_result, outputId) => {
      queryClient.setQueryData(qk.project(projectId), (current: unknown) => {
        if (!current || typeof current !== "object") return current;
        const detail = current as { outputs?: Array<{ id: string }> };
        return { ...detail, outputs: detail.outputs?.filter((output) => output.id !== outputId) ?? [] };
      });
      void queryClient.invalidateQueries({ queryKey: qk.project(projectId) });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      void queryClient.invalidateQueries({ queryKey: ["library-assets"] });
    },
  });
}
