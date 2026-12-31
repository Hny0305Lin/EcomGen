import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";

import {
  ASSET_FIXTURE,
  GENERATE_JOB_FIXTURE,
  ITEM_ID,
  PLAN_JOB_FIXTURE,
  PROJECT_ID,
  STORYBOARD_FIXTURE,
  STORYBOARD_ITEM_B_FIXTURE,
  STORYBOARD_ITEM_FIXTURE,
  USER_TEMPLATE_FIXTURE,
  projectDetailPayload,
  storyboardPayload,
} from "../../test/msw/fixtures";
import { saveSuiteShots } from "../../lib/suiteSelection";
import { BASE, userTemplateStore } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { WorkbenchPage } from "./WorkbenchPage";

function renderSetup() {
  return renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId" element={<WorkbenchPage />} />
    </Routes>,
    { initialEntries: [`/projects/${PROJECT_ID}?view=setup`] },
  );
}

function renderStoryboard() {
  return renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId" element={<WorkbenchPage />} />
    </Routes>,
    { initialEntries: [`/projects/${PROJECT_ID}?view=storyboard`] },
  );
}

/** 规划提交类用例的公共前置：/projects 与 planning-jobs 的 stub，并收集最后一次请求体。 */
function usePlanningCapture() {
  const captured: Record<string, unknown> = {};
  server.use(
    http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload())),
    http.post(`${BASE}/projects/:projectId/planning-jobs`, async ({ request }) => {
      Object.assign(captured, await request.json());
      return HttpResponse.json({ ...PLAN_JOB_FIXTURE, status: "QUEUED", progress: 8 }, { status: 202 });
    }),
  );
  return captured;
}

describe("工作台 · 规划", () => {
  it("提交后等待规划成功再打开分镜，只有手动确认才为选中的分镜出图", async () => {
    const captured = usePlanningCapture();
    let finishPlan!: () => void;
    const pending = new Promise<void>((resolve) => { finishPlan = resolve; });
    const requests: unknown[] = [];
    server.use(
      http.get(BASE + "/jobs/:jobId", async () => {
        await pending;
        return HttpResponse.json({ ...PLAN_JOB_FIXTURE, status: "SUCCEEDED", progress: 100 });
      }),
      http.post(BASE + "/projects/:projectId/storyboard/confirm", async ({ request }) => {
        requests.push(await request.json());
        return HttpResponse.json({ ...STORYBOARD_FIXTURE, status: "CONFIRMED" });
      }),
      http.post(BASE + "/projects/:projectId/generation-jobs", async ({ request }) => {
        requests.push(await request.json());
        return HttpResponse.json({ jobs: [GENERATE_JOB_FIXTURE] }, { status: 202 });
      }),
    );

    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "生成分镜" }));
    await screen.findByText("排队中");
    expect(captured).toMatchObject({ planningMode: "AI", autoGenerate: false });
    expect(screen.getByRole("button", { name: "1 配置" })).toHaveAttribute("aria-current", "step");
    fireEvent.click(screen.getByRole("button", { name: "收起配置面板" }));
    finishPlan();

    const shot = await screen.findByRole("checkbox", { name: "选择白底/纯色底产品主图" });
    expect(screen.getByRole("button", { name: "2 分镜" })).toHaveAttribute("aria-current", "step");
    const confirm = screen.getByRole("button", { name: "确认并生成" });
    expect(confirm).toBeDisabled();
    fireEvent.click(shot);
    expect(requests).toEqual([]);
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByRole("button", { name: "3 结果" })).toHaveAttribute("aria-current", "step"));
    expect(requests).toEqual([{ version: STORYBOARD_FIXTURE.version }, { storyboardItemIds: [ITEM_ID] }]);
  });

  it("在分镜页重新规划后显示最新批次，清空旧批次的勾选", async () => {
    usePlanningCapture();
    let completed = false;
    const nextBoard = { ...STORYBOARD_FIXTURE, version: 2 };
    const nextShot = { ...STORYBOARD_ITEM_B_FIXTURE, storyboardVersion: 2 };
    server.use(
      http.get(BASE + "/projects/:projectId/storyboard", () => HttpResponse.json(completed
        ? storyboardPayload(nextBoard, [STORYBOARD_ITEM_FIXTURE, nextShot])
        : storyboardPayload(STORYBOARD_FIXTURE, [STORYBOARD_ITEM_FIXTURE]))),
      http.get(BASE + "/jobs/:jobId", () => {
        completed = true;
        return HttpResponse.json({ ...PLAN_JOB_FIXTURE, status: "SUCCEEDED", progress: 100 });
      }),
    );

    renderStoryboard();
    fireEvent.click(await screen.findByRole("checkbox", { name: "选择白底/纯色底产品主图" }));
    expect(screen.getByRole("button", { name: "确认并生成" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "生成分镜" }));
    expect(await screen.findByRole("checkbox", { name: "选择场景化生活图" })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "选择白底/纯色底产品主图" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "确认并生成" })).toBeDisabled();
  });

  it("切换出图分类时只显示对应的手动模板", async () => {
    const user = userEvent.setup();

    renderSetup();
    await screen.findByDisplayValue("无线耳机 SPU");
    await user.click(screen.getByRole("button", { name: "手动选择" }));

    expect(await screen.findByRole("button", { name: "白底/纯色底产品主图" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "平铺图" })).not.toBeInTheDocument();

    const productType = screen.getByRole("combobox", { name: "出图分类" });
    await user.selectOptions(productType, "APPAREL");

    expect(await screen.findByRole("button", { name: "平铺图" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "白底/纯色底产品主图" })).not.toBeInTheDocument();
  });

  it("手动选择后提交规划方式和 requestedTypes", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderSetup();
    expect(await screen.findByDisplayValue("无线耳机 SPU")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "手动选择" }));
    await user.click(await screen.findByRole("button", { name: "白底/纯色底产品主图" }));
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => {
      expect(captured).toMatchObject({
        planningMode: "MANUAL",
        imageTypes: ["hero-image"],
        requestedTypes: ["hero-image"],
        candidatesPerType: 1,
        imageResolution: "1K",
        imageAspectRatio: "AUTO",
      });
    });
    expect(await screen.findByText("排队中")).toBeInTheDocument();
    expect(captured).not.toHaveProperty("targetImageCount");
  });

  it("分镜页选择固定分镜后会随手动规划请求提交", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderStoryboard();
    await user.click(await screen.findByRole("button", { name: "文字创意内容" }));
    expect(screen.getByRole("button", { name: "文字创意内容" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "1 配置" }));
    expect(await screen.findByText("已选择 1 个固定分镜，本次将按固定范围手动规划。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => expect(captured).toMatchObject({
      planningMode: "MANUAL",
      requestedFixedShotIds: ["text-creative"],
    }));
  });

  it("AI 智能规划不提交手动选择的图片类型", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderSetup();
    await screen.findByDisplayValue("无线耳机 SPU");
    await user.click(screen.getByRole("button", { name: "手动选择" }));
    await user.click(await screen.findByRole("button", { name: "白底/纯色底产品主图" }));
    await user.click(screen.getByRole("button", { name: "AI 智能规划" }));
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => expect(captured).toMatchObject({ planningMode: "AI", targetImageCount: 6 }));
    expect(captured).not.toHaveProperty("requestedTypes");
    expect(captured).not.toHaveProperty("imageTypes");
  });

  it("将所选电商视觉配方随规划任务提交", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderSetup();
    await screen.findByDisplayValue("无线耳机 SPU");
    await user.click(screen.getByRole("button", { name: "一图裂变套图" }));
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => expect(captured.ecommerceSkillRecipeIds).toEqual(["fission-pattern"]));
  });

  it("多选电商视觉配方时按选择顺序一起提交", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderSetup();
    await screen.findByDisplayValue("无线耳机 SPU");
    await user.click(screen.getByRole("button", { name: "一图裂变套图" }));
    await user.click(screen.getByRole("button", { name: "商品详情模块" }));
    expect(await screen.findByText("已选 2 个配方，6 镜将按选择顺序平均分配，每个配方至少 1 镜。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => expect(captured.ecommerceSkillRecipeIds).toEqual(["fission-pattern", "item-detail"]));
  });

  it("通用类只显示通用配方，切回通用类后不提交之前选中的人台", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();
    renderSetup();
    const category = await screen.findByLabelText("出图分类");
    expect(screen.queryByText("服装人台多视角")).not.toBeInTheDocument();
    await user.selectOptions(category, "APPAREL");
    expect(screen.queryByText("庭院效果图")).not.toBeInTheDocument();
    await user.click(screen.getByText("服装人台多视角"));
    await user.selectOptions(category, "GENERAL");
    expect(screen.queryByText("服装人台多视角")).not.toBeInTheDocument();
    expect(screen.queryByText("规划图片上限")).not.toBeInTheDocument();
    for (const name of ["户外场景图", "室内场景图", "庭院效果图"]) await user.click(screen.getByText(name));
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));
    await waitFor(() => expect(captured.ecommerceSkillRecipeIds).toEqual(["outdoor-scene", "indoor-scene", "courtyard-scene"]));
  });

  it("看图推理可覆盖全部张数，也可为所选配方留出名额并单独调节", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();
    renderSetup();
    await user.click(await screen.findByRole("button", { name: "根据已上传的图片自动推理" }));
    expect(screen.getByText("共 6 张，全部自动推理")).toBeInTheDocument();
    await user.click(screen.getByText("庭院效果图"));
    expect(screen.getByLabelText("增加自动推理张数")).toBeDisabled();
    await user.click(screen.getByLabelText("减少自动推理张数"));
    expect(screen.getByText("共 6 张，自动推理 4 张，所选配方 2 张")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));
    await waitFor(() => expect(captured).toMatchObject({ planningMode: "AI", targetImageCount: 6, autoInferenceCount: 4, ecommerceSkillRecipeIds: ["courtyard-scene"] }));
    expect(captured).not.toHaveProperty("userInstruction");
  });

  it("拖入参考图后立即开启推理，等上传和项目刷新后才可提交", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const reference = { ...ASSET_FIXTURE, id: "new-style", kind: "REFERENCE", role: "STYLE_REFERENCE" };
    let uploaded = false;
    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ assets: uploaded ? [ASSET_FIXTURE, reference] : [ASSET_FIXTURE] }))),
      http.post(`${BASE}/projects/:projectId/assets`, async () => {
        await pending;
        uploaded = true;
        return HttpResponse.json(reference);
      }),
    );
    const user = userEvent.setup();
    renderSetup();
    const kinds = await screen.findByRole("group", { name: "素材类型" });
    await user.click(within(kinds).getByRole("button", { name: "参考图" }));
    const files = [new File(["reference"], "style.png", { type: "image/png" })];
    fireEvent.drop(screen.getByLabelText("上传素材").closest("label")!, { dataTransfer: { files } });
    await user.click(screen.getByRole("button", { name: "根据已上传的图片自动推理" }));
    expect(await screen.findByRole("button", { name: "正在同步图片…" })).toBeDisabled();
    finish();
    expect(await screen.findByText("共 6 张，参考图风格 1 张，自动推理 5 张")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /生成分镜/ })).toBeEnabled();
  });

  it("自动推理会按已上传参考图逐张分配参考图风格分镜", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();
    const references = Array.from({ length: 3 }, (_, index) => ({
      id: `reference-${index + 1}`, projectId: PROJECT_ID, role: "STYLE_REFERENCE", kind: "REFERENCE",
      storagePath: `assets/reference-${index + 1}.png`, hash: `reference-${index + 1}`, originalName: `reference-${index + 1}.png`,
      mimeType: "image/png", width: 1024, height: 1024, createdAt: `2026-08-01T00:00:0${index + 1}.000Z`,
    }));
    server.use(http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ assets: [ASSET_FIXTURE, ...references] }))));
    renderSetup();
    await user.click(await screen.findByRole("button", { name: "根据已上传的图片自动推理" }));
    expect(screen.getByText("共 6 张，参考图风格 3 张，自动推理 3 张")).toBeInTheDocument();
    for (const name of ["室内场景图", "商品详情模块", "卖点主图"]) await user.click(screen.getByText(name));
    expect(screen.getByLabelText("减少自动推理张数")).toBeDisabled();
    expect(screen.getByText("共 6 张，参考图风格 3 张，自动推理 0 张，所选配方 3 张")).toBeInTheDocument();
    for (let i = 0; i < 3; i++) await user.click(screen.getByLabelText("增加规划图片数"));
    expect(screen.getByText("共 9 张，参考图风格 3 张，自动推理 3 张，所选配方 3 张")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));
    await waitFor(() => expect(captured).toMatchObject({
      targetImageCount: 9, autoInferenceCount: 6, referenceStyleCount: 3, ecommerceSkillRecipeIds: ["indoor-scene", "item-detail", "item-selling-point"],
    }));
  });

  it("允许 1 张产品图配 19 张参考图，自动补足风格镜头，不允许再增加普通镜头", async () => {
    const assets = [ASSET_FIXTURE, ...Array.from({ length: 19 }, (_, i) => ({
      ...ASSET_FIXTURE, id: "layout-" + i, role: "LAYOUT_REFERENCE", kind: "REFERENCE",
    }))];
    server.use(http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ assets }))));
    const user = userEvent.setup();
    renderSetup();
    await user.click(await screen.findByRole("button", { name: "根据已上传的图片自动推理" }));
    expect(screen.getByText("共 19 张，参考图风格 19 张，自动推理 0 张")).toBeInTheDocument();
    expect(screen.getByLabelText("增加规划图片数")).toBeDisabled();
    expect(screen.getByLabelText("减少规划图片数")).toBeDisabled();
  });

  it("自动推理需要产品图，切到手动选择不携带自动推理张数", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();
    server.use(http.get(BASE + "/projects/:projectId", () => HttpResponse.json(projectDetailPayload({ assets: [] }))));
    renderSetup();
    await user.click(await screen.findByRole("button", { name: "根据已上传的图片自动推理" }));
    expect(screen.getByRole("button", { name: /生成分镜/ })).toBeDisabled();
    await user.click(screen.getByText("手动选择"));
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));
    await waitFor(() => expect(captured.planningMode).toBe("MANUAL"));
    expect(captured).not.toHaveProperty("autoInferenceCount");
  });

  it("开启成人道具氛围图后将开关随人台规划请求提交", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderSetup();
    await user.selectOptions(await screen.findByLabelText("出图分类"), "APPAREL");
    await user.click(await screen.findByRole("button", { name: "服装人台多视角" }));
    const increase = screen.getByRole("button", { name: "增加规划图片数" });
    for (let index = 0; index < 3; index += 1) await user.click(increase);
    await user.click(await screen.findByRole("switch", { name: "成人道具氛围图" }));
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => expect(captured).toMatchObject({
      planningMode: "AI",
      ecommerceSkillRecipeIds: ["dress-form-multi-view"],
      targetImageCount: 9,
      dressFormAdultProps: true,
    }));
  });

  it("AI 规划图片数在 1 到 12 之间调整并随请求提交", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderSetup();
    await screen.findByDisplayValue("无线耳机 SPU");
    const increase = screen.getByRole("button", { name: "增加规划图片数" });
    for (let index = 0; index < 6; index += 1) await user.click(increase);
    expect(increase).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => expect(captured).toMatchObject({ planningMode: "AI", targetImageCount: 12 }));

    const decrease = screen.getByRole("button", { name: "减少规划图片数" });
    for (let index = 0; index < 11; index += 1) await user.click(decrease);
    expect(decrease).toBeDisabled();
  });

  it("搜索服务可用时保存联网视觉研究开关", async () => {
    const user = userEvent.setup();
    let patch: Record<string, unknown> | undefined;
    server.use(
      http.get("http://127.0.0.1:8787/health", () => HttpResponse.json({ status: "ok", webResearchAvailable: true })),
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload())),
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        patch = await request.json() as Record<string, unknown>;
        return HttpResponse.json({ ...projectDetailPayload(), ...patch });
      }),
    );

    renderSetup();
    const toggle = await screen.findByRole("switch", { name: "联网视觉研究" });
    await waitFor(() => expect(toggle).toBeEnabled());
    await user.click(toggle);
    await waitFor(() => expect(patch).toEqual({ webResearchEnabled: true }));
  });

  it("失败任务展示错误并可重试", async () => {
    const user = userEvent.setup();
    let retried = false;
    server.use(
      http.get(`${BASE}/projects/:projectId`, () =>
        HttpResponse.json(
          projectDetailPayload({
            jobs: [
              {
                ...PLAN_JOB_FIXTURE,
                status: "FAILED",
                progress: 40,
                retryable: true,
                error: { message: "模型超时", requestId: "req-9" },
              },
            ],
          }),
        ),
      ),
      http.get(`${BASE}/jobs/:jobId`, () =>
        HttpResponse.json({
          ...PLAN_JOB_FIXTURE,
          status: "FAILED",
          progress: 40,
          retryable: true,
          error: { message: "模型超时", requestId: "req-9" },
        }),
      ),
      http.post(`${BASE}/jobs/:jobId/retry`, () => {
        retried = true;
        return HttpResponse.json({
          ...PLAN_JOB_FIXTURE,
          id: "eeeeeeee-ffff-4000-8111-222222222222",
          status: "QUEUED",
          progress: 0,
          retryable: false,
          error: null,
        });
      }),
    );

    renderSetup();
    expect(await screen.findByText("模型超时（请求 ID：req-9）")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重试规划" }));
    await waitFor(() => {
      expect(retried).toBe(true);
    });
  });

  it("旧的自动出图任务失败后重新规划，不能重试并自动出图", async () => {
    const captured = usePlanningCapture();
    const failed = { ...PLAN_JOB_FIXTURE, status: "FAILED", retryable: true, input: { autoGenerate: true } };
    server.use(
      http.get(BASE + "/projects/:projectId", () => HttpResponse.json(projectDetailPayload({ jobs: [failed] }))),
      http.get(BASE + "/jobs/:jobId", () => HttpResponse.json(failed)),
    );

    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "生成分镜" }));
    await waitFor(() => expect(captured.autoGenerate).toBe(false));
  });

  it("上次规划失败后，按最新的套图选择提交分镜，不重放旧任务", async () => {
    const captured = usePlanningCapture();
    const failed = { ...PLAN_JOB_FIXTURE, status: "FAILED", retryable: true, error: { message: "规划失败" } };
    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ jobs: [failed] }))),
      http.get(`${BASE}/jobs/:jobId`, () => HttpResponse.json(failed)),
    );
    const shots = ["custom-suite-new::shot-02"];
    saveSuiteShots(PROJECT_ID, shots);
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "生成分镜" }));
    await waitFor(() => expect(captured).toMatchObject({ planningMode: "MANUAL", requestedSuiteShots: shots, autoGenerate: false }));
  });

  it("像素保护且无产品图时给出失败提示", async () => {
    server.use(
      http.get(`${BASE}/projects/:projectId`, () =>
        HttpResponse.json(projectDetailPayload({ defaultMode: "PIXEL_PROTECTED", assets: [] })),
      ),
    );
    renderSetup();
    expect(await screen.findByText("像素保护需要至少一张产品图，否则生成会失败。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /生成分镜/ })).toBeDisabled();
  });

  it("手动选择可勾选自定义模板并随 requestedTypes 提交", async () => {
    const user = userEvent.setup();
    const captured = usePlanningCapture();

    renderSetup();
    expect(await screen.findByDisplayValue("无线耳机 SPU")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "手动选择" }));
    await user.click(await screen.findByRole("button", { name: "自定义节日礼盒图" }));
    await user.click(screen.getByRole("button", { name: /生成分镜/ }));

    await waitFor(() => {
      expect(captured.planningMode).toBe("MANUAL");
      expect(captured.requestedTypes).toContain("custom-a1b2c3d4");
    });
    expect(await screen.findByText("排队中")).toBeInTheDocument();
  });

  it("自定义模板管理器：新建模板按契约提交并在列表展示", async () => {
    const user = userEvent.setup();
    let created: Record<string, unknown> | undefined;
    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload())),
      http.post(`${BASE}/user-templates`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        created = body;
        const item = { ...USER_TEMPLATE_FIXTURE, id: "custom-new01", ...body };
        userTemplateStore.push(item);
        return HttpResponse.json(item, { status: 201 });
      }),
    );

    renderSetup();
    expect(await screen.findByDisplayValue("无线耳机 SPU")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "手动选择" }));
    await user.click(screen.getByRole("button", { name: "管理自定义模板" }));

    // 模态列表与背景 chip 同名，用 findAllByText 确认管理器已打开
    expect((await screen.findAllByText("自定义节日礼盒图")).length).toBeGreaterThan(1);
    await user.click(screen.getByRole("button", { name: /新建模板/ }));

    await user.type(screen.getByPlaceholderText("如：节日礼盒氛围主图"), "极简白底自定义图");
    await user.type(screen.getByPlaceholderText(/可直接粘贴提示词/), "极简白底产品图，柔和顶光。");
    await user.click(screen.getByRole("button", { name: "创建" }));

    await waitFor(() => {
      expect(created).toMatchObject({
        name: "极简白底自定义图",
        prompt: "极简白底产品图，柔和顶光。",
        defaultSize: "1024x1024",
        supportsImageReference: true,
      });
    });
    // 创建成功后列表与背景 chip 都会显示新模板名
    expect((await screen.findAllByText("极简白底自定义图")).length).toBeGreaterThan(1);
  });
});
