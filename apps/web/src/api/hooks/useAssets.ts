import { useMutation, useQueryClient } from "@tanstack/react-query";

import { adaptAsset, type AssetRole, type UserAssetKind } from "../adapters/projectDetail";
import { api, unwrap } from "../client";
import { ApiError } from "../errors";
import { qk } from "../queryKeys";
import { serializeAssetForm } from "../serializeAssetForm";

export interface UploadAssetInput {
  projectId: string;
  file: File;
  kind: UserAssetKind;
  layout?: boolean;
  purpose?: "SKU";
}

export function useUploadAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ projectId, file, kind, layout, purpose }: UploadAssetInput) => {
      const raw = await unwrap(
        api.POST("/projects/{projectId}/assets", {
          params: { path: { projectId } },
          body: {
            file: file as unknown as string,
            ...(layout ? { role: "LAYOUT_REFERENCE" as const } : { kind }),
          },
          bodySerializer(body) {
            if (body.role) {
              const form = new FormData();
              form.append("role", body.role);
              if (purpose) form.append("purpose", purpose);
              form.append("file", file);
              return form;
            }
            return serializeAssetForm({ file, kind: body.kind ?? kind, purpose });
          },
        }),
      );
      const asset = adaptAsset(raw);
      if (!asset) {
        throw new ApiError({ code: "UNKNOWN", message: "上传响应无法解析", status: 0 });
      }
      return asset;
    },
    onSuccess: (_asset, { projectId }) => {
      void queryClient.invalidateQueries({ queryKey: qk.project(projectId) });
    },
  });
}

export function useDeleteAsset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ assetId }: { assetId: string; projectId: string }) => {
      await api.DELETE("/assets/{assetId}", { params: { path: { assetId } } });
    },
    onSuccess: (_result, { projectId }) => {
      void queryClient.invalidateQueries({ queryKey: qk.project(projectId) });
    },
  });
}

export function useUpdateAssetRole(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ assetId, role }: { assetId: string; role: AssetRole }) => {
      const raw = await unwrap(api.PATCH("/assets/{assetId}", { params: { path: { assetId } }, body: { role } }));
      const asset = adaptAsset(raw);
      if (!asset) throw new ApiError({ code: "UNKNOWN", message: "素材用途更新响应无法解析", status: 0 });
      return asset;
    },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: qk.project(projectId) }); },
  });
}


