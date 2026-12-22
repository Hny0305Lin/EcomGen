import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, expect, it } from "vitest";

import { clearForgeJobId, saveForgeJobId } from "../../lib/forgeJobState";
import { suiteFixtures } from "../../test/msw/fixtures";
import { BASE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { SuiteForgePage } from "./SuiteForgePage";

afterEach(clearForgeJobId);

it("重新打开已保存的反推任务时能查看和备份分镜，不再误导用户去资产库", async () => {
  const jobId = "sample-committed";
  const sample = suiteFixtures(1)[0]!;
  const suite = { ...sample, shots: [{ ...sample.shots[0]!, promptTemplate: "已保存的分镜内容" }] };
  saveForgeJobId(jobId);
  server.use(
    http.get(BASE + "/suite-forge-jobs", () => HttpResponse.json({ items: [] })),
    http.get(BASE + "/jobs/:jobId", () => HttpResponse.json({ id: jobId, status: "SUCCEEDED", progress: 100 })),
    http.get(BASE + "/suite-forge-jobs/:jobId/result", () =>
      HttpResponse.json({ jobId, status: "COMMITTED", suite, suiteId: suite.id }),
    ),
  );
  renderWithProviders(<SuiteForgePage />, { initialEntries: ["/suite-forge"] });
  const show = await screen.findByRole("button", { name: "查看已保存的模板" }, { timeout: 5000 });
  expect(screen.queryByText("去资产库")).not.toBeInTheDocument();
  expect(screen.getByText(/不会新建项目/)).toBeInTheDocument();
  fireEvent.click(show);
  fireEvent.click(await screen.findByText("1. " + suite.shots[0]!.displayName));
  await waitFor(() => expect(screen.getByText("已保存的分镜内容")).toBeVisible());
  expect(screen.getByRole("button", { name: "下载模板备份" })).toBeEnabled();
});
