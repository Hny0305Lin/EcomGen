import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { afterEach, expect, it } from "vitest";

import { clearForgeJobId, saveForgeJobId } from "../../lib/forgeJobState";
import { PLAN_JOB_FIXTURE, PROJECT_FIXTURE, suiteFixtures } from "../../test/msw/fixtures";
import { BASE, suiteStore } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { WorkbenchPage } from "../workbench/WorkbenchPage";
import { SuiteForgePage } from "./SuiteForgePage";

afterEach(clearForgeJobId);

it("重新打开已保存的反推任务时能查看和备份分镜，不再误导用户去资产库", async () => {
  const jobId = "sample-committed";
  const sample = suiteFixtures(1)[0]!;
  const suite = { ...sample, shots: [{ ...sample.shots[0]!, promptTemplate: "入库时的分镜内容" }] };
  saveForgeJobId(jobId);
  server.use(
    http.get(BASE + "/suites/:suiteId", () => HttpResponse.json({
      ...suite, shots: [{ ...suite.shots[0], promptTemplate: "已保存的分镜内容" }],
    })),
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

it("从已保存的套图直接创建项目，带入当前套图全部分镜并按顺序提交生成", async () => {
  const jobId = "job-from-suite";
  const sample = { ...suiteFixtures(3)[2]!, id: "custom-suite-lights" };
  suiteStore.push(sample);
  saveForgeJobId(jobId);
  const project = {};
  const plan = {};
  server.use(
    http.get(BASE + "/suite-forge-jobs", () => HttpResponse.json({ items: [] })),
    http.get(BASE + "/jobs/:jobId", () => HttpResponse.json({ id: jobId, status: "SUCCEEDED", progress: 100 })),
    http.get(BASE + "/suite-forge-jobs/:jobId/result", () => HttpResponse.json({
      jobId, status: "COMMITTED", suite: { ...sample, shots: sample.shots.slice(0, 1) }, suiteId: sample.id,
    })),
    http.get(BASE + "/suites/" + sample.id, () => HttpResponse.json(sample)),
    http.post(BASE + "/projects", async ({ request }) => {
      Object.assign(project, await request.json());
      return HttpResponse.json(PROJECT_FIXTURE, { status: 201 });
    }),
    http.post(BASE + "/projects/:projectId/planning-jobs", async ({ request }) => {
      Object.assign(plan, await request.json());
      return HttpResponse.json(PLAN_JOB_FIXTURE, { status: 202 });
    }),
  );
  renderWithProviders(
    <Routes>
      <Route path="/suite-forge" element={<SuiteForgePage />} />
      <Route path="/projects/:projectId" element={<WorkbenchPage />} />
    </Routes>, { initialEntries: ["/suite-forge"] },
  );
  const start = await screen.findByRole("button", { name: "使用此套图创建项目" });
  await waitFor(() => expect(start).toBeEnabled());
  fireEvent.click(start);
  expect(await screen.findByText(sample.shots[1]!.displayName)).toBeVisible();
  expect(project).toMatchObject({ name: sample.name, defaultMode: "CREATIVE", imageModelId: expect.any(String) });
  expect(plan).toEqual({});
  fireEvent.click(screen.getByRole("button", { name: "生成分镜并出图" }));
  await waitFor(() => expect(plan).toMatchObject({
    planningMode: "MANUAL", autoGenerate: true, requestedSuiteShots: sample.shots.map((shot) => sample.id + "::" + shot.shotId),
  }));
  expect(plan).not.toHaveProperty("requestedTypes");
});
