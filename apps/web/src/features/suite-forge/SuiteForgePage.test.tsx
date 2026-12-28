import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import { clearForgeJobId, saveForgeJobId } from "../../lib/forgeJobState";
import { PLAN_JOB_FIXTURE, PROJECT_FIXTURE, PROVIDER_ID, suiteFixtures } from "../../test/msw/fixtures";
import { BASE, suiteStore } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { WorkbenchPage } from "../workbench/WorkbenchPage";
import { SuiteForgePage } from "./SuiteForgePage";

afterEach(() => { clearForgeJobId(); vi.restoreAllMocks(); });

const failedForge = {
  ...PLAN_JOB_FIXTURE, id: "failed-forge", type: "SUITE_FORGE", status: "FAILED", progress: 100, retryable: true,
  input: {
    providerId: PROVIDER_ID, modelId: "gpt-4o",
    sources: [{ originalName: "首图.png" }, { originalName: "细节.png" }],
    hints: { name: "洁面乳套图", l1: "护肤个护", l2: "面部护理", leaf: "洁面乳", targetShotCount: 8, userInstruction: "背景统一为暖米色" },
  },
  error: { message: "套图反推结果未通过契约校验" },
};

function mockForgeRecovery(job = failedForge) {
  saveForgeJobId(job.id);
  server.use(
    http.get(BASE + "/suite-forge-jobs", () => HttpResponse.json({ items: [] })),
    http.get(BASE + "/jobs/:jobId", ({ params }) => HttpResponse.json({ ...job, id: params.jobId })),
    http.get(BASE + "/suite-categories", () => HttpResponse.json({ l1: ["护肤个护"], l2: { "护肤个护": ["面部护理"] } })),
  );
}

it("刷新失败任务后恢复源图与全部参数，修改、排序后连续失败仍可直接重试", async () => {
  mockForgeRecovery();
  const forms: FormData[] = [];
  // jsdom 的 FormData 无法被 Node fetch 解析，直接记录序列化器生成的表单。
  const append = FormData.prototype.append;
  vi.spyOn(FormData.prototype, "append").mockImplementation(function (this: FormData, key: string, value: string | Blob, filename?: string) {
    if (!forms.includes(this)) forms.push(this);
    if (typeof value === "string") (append as (key: string, value: string) => void).call(this, key, value);
    else append.call(this, key, value, filename);
  });
  server.use(http.post(BASE + "/suite-forge-jobs", () => {
    return HttpResponse.json({ ...failedForge, id: "retried-forge-" + forms.length }, { status: 202 });
  }));
  renderWithProviders(<SuiteForgePage />);
  await waitFor(() => expect(screen.getByDisplayValue("洁面乳套图")).toBeVisible());
  expect(screen.getByDisplayValue("洁面乳")).toBeVisible();
  expect(screen.getByDisplayValue("背景统一为暖米色")).toBeVisible();
  expect(await screen.findByText("面部护理")).toBeVisible();
  await waitFor(() => expect(screen.getAllByText("OpenAI 官方 / gpt-4o").length).toBeGreaterThan(0));
  expect(screen.getByRole("img", { name: "首图.png" })).toHaveAttribute("src", expect.stringContaining("/files/suite-forge/failed-forge/0"));
  expect(screen.getByText(/已保留 2 张源图/)).toBeVisible();
  fireEvent.change(screen.getByDisplayValue("背景统一为暖米色"), { target: { value: "保留对比结构" } });
  fireEvent.click(screen.getByRole("button", { name: "将 细节.png 前移" }));
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(forms).toHaveLength(1));
  const first = forms[0]!;
  expect(Object.fromEntries(first)).toMatchObject({
    sourceJobId: "failed-forge", sourceOrder: '["source:1","source:0"]',
    providerId: PROVIDER_ID, modelId: "gpt-4o", name: "洁面乳套图", l1: "护肤个护", l2: "面部护理", leaf: "洁面乳", targetShotCount: "8", userInstruction: "保留对比结构",
  });
  expect(first.getAll("files")).toEqual([]);
  await waitFor(() => expect(screen.getByRole("img", { name: "首图.png" })).toHaveAttribute("src", expect.stringContaining("retried-forge-1")));
  expect(screen.getByDisplayValue("保留对比结构")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "重新反推" }));
  await waitFor(() => expect(forms).toHaveLength(2));
  expect(forms[1]!.get("sourceJobId")).toBe("retried-forge-1");
  expect(forms[1]!.get("userInstruction")).toBe("保留对比结构");
  fireEvent.click(screen.getByRole("button", { name: "清空" }));
  expect(screen.queryByRole("img", { name: "首图.png" })).not.toBeInTheDocument();
  expect(screen.queryByDisplayValue("洁面乳套图")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "开始反推" })).toBeEnabled();
});

it("任务查询暂时失败时保留恢复入口，重新加载后能找回源图和参数", async () => {
  mockForgeRecovery();
  server.use(http.get(BASE + "/jobs/:jobId", () => HttpResponse.json({ error: { code: "INTERNAL_ERROR", message: "暂时无法读取" } }, { status: 503 }), { once: true }));
  renderWithProviders(<SuiteForgePage />);
  const reload = await screen.findByRole("button", { name: "重新加载原任务" });
  expect(localStorage.getItem("ecomgen.suiteForge.lastJobId")).toBe(failedForge.id);
  fireEvent.click(reload);
  await waitFor(() => expect(screen.getByDisplayValue("洁面乳套图")).toBeVisible());
  expect(screen.getByRole("img", { name: "首图.png" })).toBeVisible();
  expect(screen.getByRole("button", { name: "重试" })).toBeEnabled();
});

it("结果待核实时保留表单，用户确认后才重新发送请求", async () => {
  mockForgeRecovery({ ...failedForge, error: { message: "请求已发出，执行结果待核实" } });
  const submit = vi.fn(() => HttpResponse.json({ ...failedForge, id: "retry-confirmed" }, { status: 202 }));
  server.use(http.post(BASE + "/suite-forge-jobs", submit));
  renderWithProviders(<SuiteForgePage />);
  await waitFor(() => expect(screen.getByDisplayValue("洁面乳套图")).toBeVisible());
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(screen.getByText(/继续会重新发送模型请求/)).toBeVisible());
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "确认重新反推" }));
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
});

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
