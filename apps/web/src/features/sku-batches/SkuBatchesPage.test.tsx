import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes, useLocation } from "react-router";
import { describe, expect, it } from "vitest";

import type { components } from "../../api/schema";
import { BASE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { SkuBatchesPage } from "./SkuBatchesPage";

type Batch = components["schemas"]["SkuBatchHistoryItem"];
const batch: Batch = {
  id: "12121212-3434-4567-8abc-123456789abc",
  projectId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  projectName: "无线耳机 SPU",
  category: "GENERAL",
  composition: "PRESERVE_COMPOSITION",
  status: "SUCCEEDED",
  sceneDescription: "",
  sceneReferenceAssetIds: [],
  previewSkuId: null,
  previewConfirmed: false,
  imageResolution: "1K",
  imageAspectRatio: "AUTO",
  estimatedCost: { status: "UNKNOWN", imageCount: 0, unit: "provider-defined" },
  preflight: { modelId: null, providerId: null, imageApiKind: null, limit: 0, assets: [] },
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
  skus: [{
    id: "abababab-cdcd-4efe-8012-3456789abcde",
    jobId: null,
    skuCode: "EAR-BLACK",
    name: "黑色耳机",
    variant: "黑色",
    assetIds: [],
    storyboardItemId: null,
    status: "READY",
    progress: 0,
    retryable: false,
    error: null,
  }],
};

function CurrentPath() {
  const location = useLocation();
  return <output aria-label="当前地址">{location.pathname}</output>;
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/sku-batches" element={<SkuBatchesPage />} />
      <Route path="/sku-batches/:batchId" element={<CurrentPath />} />
    </Routes>,
    { initialEntries: ["/sku-batches"] },
  );
}

describe("SKU 图裂变 · 历史批次", () => {
  it("可搜索项目与 SKU，点击批次进入独立工作区", async () => {
    const user = userEvent.setup();
    server.use(http.get(`${BASE}/sku-batches`, () => HttpResponse.json({ items: [batch] })));
    renderPage();

    const row = await screen.findByRole("row", { name: /黑色耳机.*无线耳机 SPU/ });
    await user.type(screen.getByRole("textbox", { name: "搜索 SKU 历史批次" }), "EAR-BLACK");
    expect(row).toBeInTheDocument();
    await user.click(within(row).getAllByRole("button")[0]!);
    expect(await screen.findByLabelText("当前地址")).toHaveTextContent(`/sku-batches/${batch.id}`);
  });

  it("删除确认后从历史列表移除该批次", async () => {
    const user = userEvent.setup();
    let deleted = false;
    server.use(
      http.get(`${BASE}/sku-batches`, () => HttpResponse.json({ items: deleted ? [] : [batch] })),
      http.delete(`${BASE}/sku-batches/:batchId`, () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();

    const row = await screen.findByRole("row", { name: /黑色耳机.*无线耳机 SPU/ });
    await user.click(within(row).getByRole("button", { name: "删除 黑色耳机" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText("删除历史批次？").length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole("button", { name: "删除批次" }));

    await waitFor(() => expect(deleted).toBe(true));
    expect(await screen.findByText("还没有 SKU 批次")).toBeInTheDocument();
  });
});
