import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ASSET_FIXTURE,
  ASSET_ID,
  COPYWRITING_JOB_FIXTURE,
  PLAN_JOB_FIXTURE,
  GENERATE_JOB_FIXTURE,
  OUTPUT_FIXTURE,
  PROJECT_FIXTURE,
  PROJECT_ID,
  PROVIDER_ID,
  projectDetailPayload,
} from "../../test/msw/fixtures";
import { BASE, LIBRARY_ITEM_FIXTURE, PROVIDER_FIXTURE } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { WorkbenchPage } from "./WorkbenchPage";
import { colorPrompt } from "./SkuColorEditor";

function renderWorkbench(view = "setup") {
  return renderWithProviders(
    <Routes>
      <Route path="/projects/:projectId" element={<WorkbenchPage />} />
    </Routes>,
    { initialEntries: [`/projects/${PROJECT_ID}?view=${view}`] },
  );
}

describe("SKU 换色提示词", () => {
  it("灯类商品换色时同步调整受光环境，同时锁定场景结构和未受光区域", () => {
    const prompt = colorPrompt("暖黄色", { name: "窗帘灯串", variant: "彩色", assetIds: [ASSET_ID] });
    expect(prompt).toContain("邻近地面、背景、窗帘、椅面");
    expect(prompt).toContain("地面与有光泽表面呈现相应反射");
    expect(prompt).toContain("未受灯光影响的区域保持原样");
    expect(prompt).toContain("不要给整张图片套统一色彩滤镜");
    expect(prompt).toContain("保持场景、背景和道具的位置、结构、纹理及固有颜色不变");
  });

  it("非灯类商品只改商品主色并保持背景光影", () => {
    const prompt = colorPrompt("白色", { name: "桌面支架", variant: "蓝色", assetIds: [ASSET_ID] });
    expect(prompt).toContain("只替换主体表面的主色");
    expect(prompt).toContain("保持原图背景、道具、光影与构图一致");
    expect(prompt).not.toContain("邻近地面、背景、窗帘、椅面");
  });
});

describe("工作台 · 配置", () => {
  it("换色识别主图与原色，多选和自定义颜色去重，预检只在确认后发送逐色修改的提示词", async () => {
    const user = userEvent.setup();
    let submitted: unknown;
    let precheck: unknown;
    const batch = {
      id: "recolor-batch", projectId: PROJECT_ID, category: "GENERAL", composition: "RECOLOR", status: "PRECHECKED",
      sceneDescription: "", sceneReferenceAssetIds: [], imageResolution: "1K", imageAspectRatio: "AUTO", estimatedCost: { imageCount: 3 },
      preflight: { originalColor: "白色", modelId: PROJECT_FIXTURE.imageModelId, providerId: PROVIDER_ID, limit: 3, assets: [{ ...ASSET_FIXTURE, name: "商品.png" }] },
      skus: ["暖色", "蓝色", "雾霾灰"].map((variant, i) => ({ id: "color-" + i, variant, name: "桌面支架", status: "READY", assetIds: [ASSET_ID], jobId: null })),
    };
    server.use(
      http.post(BASE + "/projects/:id/assets", () => HttpResponse.json(ASSET_FIXTURE)),
      http.post(BASE + "/projects/:id/copywriting-jobs", async ({ request }) => {
        expect(await request.json()).toMatchObject({ target: "SKU_CLASSIFY", skuImages: [{ rowIndex: 0, assetIds: [ASSET_ID] }] });
        return HttpResponse.json(COPYWRITING_JOB_FIXTURE);
      }),
      http.get(BASE + "/jobs/:jobId", () => HttpResponse.json({ ...COPYWRITING_JOB_FIXTURE, status: "SUCCEEDED" })),
      http.get(BASE + "/copywriting-jobs/:jobId/result", () => HttpResponse.json({
        target: "SKU_CLASSIFY", content: JSON.stringify({ rows: [{ rowIndex: 0, productType: "桌面支架", category: "GENERAL", originalColor: "白色" }] }),
      })),
      http.post(BASE + "/projects/:id/sku-batches", async ({ request }) => {
        precheck = await request.json();
        return HttpResponse.json({ batch, warnings: [] });
      }),
      http.get(BASE + "/projects/:id/sku-batches", () => HttpResponse.json({ items: precheck ? [batch] : [] })),
      http.post(BASE + "/sku-batches/:id/confirm", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({ batch: { ...batch, status: "QUEUED" }, jobs: [] });
      }),
    );
    renderWorkbench("setup&sku=local");
    const recognize = await screen.findByRole("button", { name: "AI 识别并填写" });
    expect(recognize).toBeDisabled();
    expect(screen.queryByLabelText("类目预设")).toBeNull();
    expect(screen.queryByLabelText(/SKU 编号/)).toBeNull();
    await user.upload(screen.getByLabelText("上传商品图"), new File(["sample"], "sample.png", { type: "image/png" }));
    await waitFor(() => expect(recognize).toBeEnabled());
    await user.click(recognize);
    await waitFor(() => expect(screen.getByLabelText("商品名称")).toHaveValue("桌面支架"));
    expect(screen.getByLabelText("商品原色")).toHaveValue("白色");
    await user.click(screen.getByRole("button", { name: "暖色" }));
    await user.click(screen.getByRole("button", { name: "蓝色" }));
    await user.type(screen.getByLabelText("自定义颜色"), "蓝色、雾霾灰{Enter}");
    expect(screen.getByRole("button", { name: "雾霾灰" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "预检素材与费用" }));
    const editor = await screen.findByLabelText("蓝色提示词");
    expect(precheck).toMatchObject({
      category: "GENERAL", composition: "RECOLOR", originalColor: "白色",
      skus: batch.skus.map(({ name, variant, assetIds }) => ({ name, variant, assetIds })),
    });
    expect((editor as HTMLTextAreaElement).value).toContain("「白色」改成「蓝色」");
    fireEvent.change(editor, { target: { value: "只改成浅蓝色，保留底座" } });
    await user.click(screen.getByRole("button", { name: "返回修改" }));
    await user.click(screen.getByRole("button", { name: "预检素材与费用" }));
    expect(await screen.findByLabelText("蓝色提示词")).toHaveValue("只改成浅蓝色，保留底座");
    expect(submitted).toBeUndefined();
    await user.click(await screen.findByRole("button", { name: "生成 3 张" }));
    await waitFor(() => expect(submitted).toMatchObject({
      action: "DIRECT", imageCount: 3, authorizeCharges: true, colorPrompts: [
        { skuId: "color-0", prompt: expect.stringContaining("暖色") },
        { skuId: "color-1", prompt: "只改成浅蓝色，保留底座" },
        { skuId: "color-2", prompt: expect.stringContaining("雾霾灰") },
      ],
    }));
  });

  it("SKU 批次支持 AI 一键填写空白 SKU 与共同场景", async () => {
    const user = userEvent.setup();
    server.use(
      http.post(BASE + "/projects/:id/copywriting-jobs", async ({ request }) => {
        expect(await request.json()).toMatchObject({ target: "SKU_BATCH", skuCategory: "电脑和办公" });
        return HttpResponse.json({
          id: "sku-scene-copywrite", projectId: PROJECT_ID, storyboardItemId: null, type: "COPYWRITE", status: "QUEUED", progress: 0,
          retryable: true, requestFingerprint: "sku-scene-copywrite", providerId: PROVIDER_ID, modelId: "gpt-4o", estimatedCost: null,
          actualCost: null, cancelRequested: false, error: null, createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z",
        }, { status: 202 });
      }),
      http.get(BASE + "/jobs/:jobId", ({ params }) => HttpResponse.json({
        id: params.jobId as string, projectId: PROJECT_ID, storyboardItemId: null, type: "COPYWRITE", status: "SUCCEEDED", progress: 100,
        retryable: true, requestFingerprint: "sku-scene-copywrite", providerId: PROVIDER_ID, modelId: "gpt-4o", estimatedCost: null,
        actualCost: null, cancelRequested: false, error: null, createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:01.000Z",
      })),
      http.get(BASE + "/copywriting-jobs/:jobId/result", () => HttpResponse.json({
        jobId: "sku-scene-copywrite", projectId: PROJECT_ID, target: "SKU_BATCH",
        content: JSON.stringify({ rows: [{ name: "桌面支架", variant: "黑色" }], sceneDescription: "米白色桌面，左侧柔和窗光，商品居中展示，背景简洁，保留商品全部可见细节，不出现文字和其他品牌。" }),
        createdAt: "2026-08-01T00:00:01.000Z",
      })),
    );
    renderWorkbench("setup&sku=new");
    await screen.findByRole("button", { name: "添加 SKU" });
    const category = screen.getByLabelText("类目预设");
    await user.click(category);
    await user.click(await screen.findByText("电脑和办公", {
      selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
    }));
    const button = await screen.findByRole("button", { name: "AI 一键填写" });
    await user.click(button);
    await waitFor(() => expect(screen.getByLabelText("第1行商品名称")).toHaveValue("桌面支架"));
    expect(screen.getByPlaceholderText("颜色、款式等变体")).toHaveValue("黑色");
    await waitFor(() => expect(screen.getByLabelText("共同场景描述")).toHaveValue(
      "米白色桌面，左侧柔和窗光，商品居中展示，背景简洁，保留商品全部可见细节，不出现文字和其他品牌。",
    ));
  });

  it("通用普货先按逐行图片识别，再按识别类目填写 SKU", async () => {
    const user = userEvent.setup();
    const requests: Array<Record<string, unknown>> = [];
    server.use(
      http.post(BASE + "/projects/:id/copywriting-jobs", async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        requests.push(body);
        const id = body.target === "SKU_CLASSIFY" ? "sku-classify-job" : "sku-fill-job";
        return HttpResponse.json({
          id, projectId: PROJECT_ID, storyboardItemId: null, type: "COPYWRITE", status: "QUEUED", progress: 0,
          retryable: true, requestFingerprint: id, providerId: PROVIDER_ID, modelId: "gpt-4o", estimatedCost: null,
          actualCost: null, cancelRequested: false, error: null, createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z",
        }, { status: 202 });
      }),
      http.get(BASE + "/jobs/:jobId", ({ params }) => HttpResponse.json({
        id: params.jobId as string, projectId: PROJECT_ID, storyboardItemId: null, type: "COPYWRITE", status: "SUCCEEDED", progress: 100,
        retryable: true, requestFingerprint: params.jobId as string, providerId: PROVIDER_ID, modelId: "gpt-4o", estimatedCost: null,
        actualCost: null, cancelRequested: false, error: null, createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:01.000Z",
      })),
      http.get(BASE + "/copywriting-jobs/:jobId/result", ({ params }) => HttpResponse.json({
        jobId: params.jobId as string, projectId: PROJECT_ID, target: params.jobId === "sku-classify-job" ? "SKU_CLASSIFY" : "SKU_BATCH",
        content: params.jobId === "sku-classify-job"
          ? JSON.stringify({ rows: [{ rowIndex: 0, category: "COMPUTER", productType: "无线键盘", confidence: 0.96, summary: "可见键盘主体和按键布局" }] })
          : JSON.stringify({ rows: [{ name: "无线键盘", variant: "黑色" }], sceneDescription: "浅色办公桌面" }),
        createdAt: "2026-08-01T00:00:01.000Z",
      })),
    );
    renderWorkbench("setup&sku=new");
    await screen.findByRole("button", { name: "添加 SKU" });
    await user.click(screen.getByLabelText("类目预设"));
    await user.click(await screen.findByText("通用普货", {
      selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
    }));
    const imagePicker = await screen.findByLabelText("第1行商品图");
    await user.click(imagePicker);
    await user.click(await screen.findByText("商品真值 · product.png", {
      selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
    }));
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "AI 识别并填写" }));
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0]).toMatchObject({
      target: "SKU_CLASSIFY", skuCategory: "通用普货", skuRows: [{ name: "", variant: "" }],
      skuImages: [{ rowIndex: 0, assetIds: [ASSET_ID] }],
    });
    expect(requests[1]).toMatchObject({
      target: "SKU_BATCH", skuCategory: "电脑和办公",
      skuImages: [{ rowIndex: 0, assetIds: [ASSET_ID] }],
      userInstruction: expect.stringContaining("第1行：电脑和办公 · 无线键盘（96%）可见键盘主体和按键布局"),
    });
    await waitFor(() => expect(screen.getByLabelText("第1行商品名称")).toHaveValue("无线键盘"));
    await waitFor(() => expect(screen.getByLabelText("共同场景描述")).toHaveValue("浅色办公桌面"));
    expect(screen.getByText(/电脑和办公 · 无线键盘 · 置信度 96%/)).toBeInTheDocument();
  });

  it("SKU 留空自动编号，填充只补下方空白名称，各行图片和试样选择保持对应", async () => {
    const user = userEvent.setup();
    let payload: unknown;
    server.use(http.post(BASE + "/projects/:id/sku-batches", async ({ request }) => {
      payload = await request.json();
      return HttpResponse.json({ error: { message: "仅检查预检参数" } }, { status: 400 });
    }));
    renderWorkbench("setup&sku=new");
    const add = await screen.findByRole("button", { name: "添加 SKU" });
    const category = screen.getByLabelText("类目预设");
    await user.click(category);
    const general = await screen.findByText("通用普货", {
      selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
    });
    await user.click(general);
    expect(screen.getByText("请核对商品材质、外形、标识、连接件等可见细节，并补充主体关键部位的特写，避免遗漏。")).toBeVisible();
    await user.click(add);
    await user.click(add);
    fireEvent.change(screen.getByLabelText("第1行商品名称"), { target: { value: "编织挂绳" } });
    fireEvent.change(screen.getByLabelText("第2行 SKU 编号（选填）"), { target: { value: "SKU-01" } });
    fireEvent.change(screen.getByLabelText("第2行商品名称"), { target: { value: "皮革挂绳" } });
    fireEvent.change(screen.getAllByPlaceholderText("颜色、款式等变体")[2]!, { target: { value: "红色" } });
    await user.click(screen.getByRole("button", { name: "一键填充" }));
    expect(screen.getByLabelText("第2行商品名称")).toHaveValue("皮革挂绳");
    expect(screen.getByLabelText("第3行商品名称")).toHaveValue("编织挂绳");
    expect(screen.getByText(/保持「编织挂绳」商品主体完全不变/)).toBeVisible();
    for (const i of [1, 2, 3]) {
      const field = screen.getByLabelText("第" + i + "行商品图");
      await user.click(field);
      const option = await screen.findByText("商品真值 · product.png", {
        selector: ".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option-content",
      });
      await user.click(option);
      await user.keyboard("{Escape}");
      expect(screen.getAllByAltText("product.png")).toHaveLength(i);
    }
    fireEvent.change(screen.getByLabelText("共同场景描述"), { target: { value: "浅色桌面" } });
    await user.click(screen.getByRole("button", { name: "预检素材与费用" }));
    await waitFor(() => expect(payload).toMatchObject({
      category: "GENERAL", previewSkuCode: "SKU-02", sceneDescription: "浅色桌面",
      skus: [
        { name: "编织挂绳", assetIds: [ASSET_ID] },
        { name: "皮革挂绳", skuCode: "SKU-01", assetIds: [ASSET_ID] },
        { name: "编织挂绳", variant: "红色", assetIds: [ASSET_ID] },
      ],
    }));
  });

  it("SKU 批次刷新后只显示本批次历史，确认样图后仅授权剩余张数", async () => {
    const user = userEvent.setup();
    let body: unknown;
    const batch = {
      id: "current-batch", projectId: PROJECT_ID, category: "PHONE", composition: "PRESERVE_COMPOSITION",
      sceneDescription: "橙色背景", status: "AWAITING_CONFIRMATION", previewSkuId: "row-1", previewConfirmed: false,
      imageResolution: "1K", imageAspectRatio: "AUTO", estimatedCost: { imageCount: 2 }, sceneReferenceAssetIds: [],
      preflight: { modelId: PROJECT_FIXTURE.imageModelId, providerId: PROVIDER_ID, limit: 3, assets: [{ ...ASSET_FIXTURE, name: "商品.png" }] },
      skus: [
        {id: "row-1", skuCode: "BLUE", name: "手机", status:"SUCCEEDED", assetIds:[ASSET_ID], jobId: OUTPUT_FIXTURE.jobId},
        {id: "row-2", skuCode: "RED", name: "手机", status:"READY", assetIds:[ASSET_ID], jobId:null},
      ],
    };
    const output = (id:string, skuBatchId:string, compiledPrompt:string) => ({ ...OUTPUT_FIXTURE, id,
      generationSnapshot: { skuBatchId, skuId: "row-1", skuCode: "BLUE", compiledPrompt } });
    server.use(
      http.get(BASE + "/projects/:id", () => HttpResponse.json(projectDetailPayload({
        outputs: [output("foreign", "other", "其他批次"), output("current", batch.id, "本次提示词"), output("old", batch.id, "上次提示词")],
      }))),
      http.get(BASE + "/projects/:id/sku-batches", () => HttpResponse.json({items:[batch]})),
      http.post(BASE + "/sku-batches/:batchId/confirm", async ({request}) => {
        body = await request.json(); return HttpResponse.json({batch,jobs:[]},{status:202});
      }),
    );
    renderWorkbench("setup&sku=" + batch.id);
    const approve = await screen.findByRole("button", {name:/确认样图，生成其余款/});
    expect(screen.getByText("本次提示词")).toBeInTheDocument();
    expect(screen.getByText("上次提示词")).toBeInTheDocument();
    expect(screen.queryByText("其他批次")).not.toBeInTheDocument();
    await user.click(approve);
    expect(body).toBeUndefined();
    await user.click(await screen.findByRole("button", {name:"授权生成 1 张"}));
    await waitFor(()=>expect(body).toEqual({expectedAspectRatio:"AUTO",action:"REMAINING",imageCount:1,authorizeCharges:true,previewJobId:OUTPUT_FIXTURE.jobId}));
  });

  it("侧栏收起时 SKU 重做使用刚保存的项目比例", async () => {
    const user = userEvent.setup();
    const batch = {
      id: "retry-batch", projectId: PROJECT_ID, category: "PHONE", composition: "PRESERVE_COMPOSITION",
      sceneDescription: "窗边桌面", status: "PARTIAL", previewSkuId: "retry-row", previewConfirmed: true,
      imageResolution: "1K", imageAspectRatio: "3:4", estimatedCost: { imageCount: 1 }, sceneReferenceAssetIds: [],
      preflight: { modelId: PROJECT_FIXTURE.imageModelId, providerId: PROVIDER_ID, limit: 3, assets: [{ ...ASSET_FIXTURE, name: "商品.png" }] },
      skus: [{ id: "retry-row", skuCode: "SKU-01", name: "手机壳", status: "SUCCEEDED", assetIds: [ASSET_ID], jobId: OUTPUT_FIXTURE.jobId }],
    };
    let savedRatio = "3:4";
    let retryBody: unknown;
    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ imageAspectRatio: savedRatio }))),
      http.get(`${BASE}/projects/:projectId/sku-batches`, () => HttpResponse.json({ items: [batch] })),
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        const body = await request.json() as { imageAspectRatio?: string };
        expect(body).toEqual({ imageAspectRatio: "1:1" });
        savedRatio = body.imageAspectRatio!;
        return HttpResponse.json({ ...PROJECT_FIXTURE, imageAspectRatio: savedRatio });
      }),
      http.post(`${BASE}/sku-batches/:batchId/skus/:skuId/retry`, async ({ request }) => {
        retryBody = await request.json();
        return HttpResponse.json({ batch, job: GENERATE_JOB_FIXTURE }, { status: 202 });
      }),
    );
    renderWorkbench("setup&sku=retry-batch");
    await screen.findByRole("button", { name: "重做该 SKU" });
    await user.click(screen.getByLabelText("图片比例"));
    await waitFor(() => {
      const option = Array.from(document.querySelectorAll(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option"))
        .find((node) => node.textContent?.includes("1:1"));
      expect(option).toBeTruthy();
    });
    const ratioOption = Array.from(document.querySelectorAll(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option"))
      .find((node) => node.textContent?.includes("1:1"));
    expect(ratioOption).toBeTruthy();
    await user.click(ratioOption as HTMLElement);
    await waitFor(() => expect(screen.getByText("当前比例 1:1")).toBeInTheDocument());
    await user.click(screen.getByLabelText("收起配置面板"));
    await user.click(screen.getByRole("button", { name: "重做该 SKU" }));
    await user.click(await screen.findByRole("button", { name: /授权生成 1 张/ }));
    await waitFor(() => expect(retryBody).toEqual({
      authorizeCharges: true, previousJobId: OUTPUT_FIXTURE.jobId, expectedAspectRatio: "1:1",
    }));
  });

  it("从任一 SKU 版本发起模板生成，并授权批次内其他 SKU", async () => {
    const user = userEvent.setup();
    let body: unknown;
    const batch = {
      id: "template-batch", projectId: PROJECT_ID, category: "GENERAL", composition: "PRESERVE_COMPOSITION",
      sceneDescription: "浅色桌面", status: "PARTIAL", previewSkuId: null, previewConfirmed: true,
      imageResolution: "1K", imageAspectRatio: "AUTO", estimatedCost: { imageCount: 2 }, sceneReferenceAssetIds: [],
      preflight: { modelId: PROJECT_FIXTURE.imageModelId, providerId: PROVIDER_ID, limit: 3, assets: [{ ...ASSET_FIXTURE, name: "商品.png" }] },
      skus: [
        { id: "template-source", skuCode: "BLUE", name: "挂绳", status: "SUCCEEDED", assetIds: [ASSET_ID], jobId: OUTPUT_FIXTURE.jobId, retryable: true },
        { id: "template-target", skuCode: "RED", name: "挂绳", status: "SUCCEEDED", assetIds: [ASSET_ID], jobId: OUTPUT_FIXTURE.jobId, retryable: true },
      ],
    };
    const source = { ...OUTPUT_FIXTURE, id: "template-source-output", storyboardItemId: "template-source",
      generationSnapshot: { skuBatchId: batch.id, skuId: "template-source", skuCode: "BLUE" } };
    const target = { ...OUTPUT_FIXTURE, id: "template-target-output", storyboardItemId: "template-target",
      generationSnapshot: { skuBatchId: batch.id, skuId: "template-target", skuCode: "RED" } };
    server.use(
      http.get(BASE + "/projects/:id", () => HttpResponse.json(projectDetailPayload({ outputs: [source, target] }))),
      http.get(BASE + "/projects/:id/sku-batches", () => HttpResponse.json({ items: [batch] })),
      http.post(BASE + "/sku-batches/:batchId/confirm", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ batch, jobs: [] }, { status: 202 });
      }),
    );
    renderWorkbench("setup&sku=" + batch.id);
    await user.click((await screen.findAllByRole("button", { name: "以此版本为模板，生成其他所有 SKU" }))[0]!);
    await user.click(screen.getByRole("button", { name: "授权生成 1 张" }));
    await waitFor(() => expect(body).toMatchObject({
      action: "TEMPLATE", templateOutputId: source.id, imageCount: 1, authorizeCharges: true, expectedAspectRatio: "AUTO",
    }));
    expect((body as { requestId?: string }).requestId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("旧系列视图地址回落到普通工作台，SKU 图裂变由独立入口管理", async () => {
    renderWorkbench("series");

    expect(await screen.findByDisplayValue("无线耳机 SPU")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "参考图生成系列图" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "全局导航" })).toHaveTextContent("SKU 图裂变");
  });

  it("展示产品图分组与像素保护角标，不展示变体", async () => {
    server.use(
      http.get(`${BASE}/projects/:projectId`, () =>
        HttpResponse.json(
          projectDetailPayload({
            defaultMode: "PIXEL_PROTECTED",
          }),
        ),
      ),
    );
    renderWorkbench();
    expect(await screen.findByDisplayValue("无线耳机 SPU")).toBeInTheDocument();
    expect(screen.queryByLabelText("变体名称")).not.toBeInTheDocument();
    expect(screen.queryByText("黑色")).not.toBeInTheDocument();
    expect(document.querySelector("[class*='assetRole']")).toHaveTextContent("产品图");
    expect(screen.getByLabelText("像素保护素材")).toBeInTheDocument();
  });

  it("素材区提供图片上传入口", async () => {
    renderWorkbench();
    await screen.findByDisplayValue("无线耳机 SPU");
    const input = screen.getByLabelText("上传素材");
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute("accept", "image/*");
    expect(screen.getByText("产品图 1/15 张，参考图 0 张，合计 1/20 张。")).toBeInTheDocument();
  });

  it("批量拖入图片只发送当前额度内的图片", async () => {
    let posted = 0;
    server.use(
      http.post(`${BASE}/projects/:projectId/assets`, () => {
        posted += 1;
        return HttpResponse.json(ASSET_FIXTURE);
      }),
    );
    renderWorkbench();
    await screen.findByDisplayValue("无线耳机 SPU");
    const input = screen.getByLabelText("上传素材");
    const files = Array.from({ length: 25 }, (_, index) => new File([`image-${index}`], `image-${index}.png`, { type: "image/png" }));
    fireEvent.drop(input.closest("label")!, { dataTransfer: { files } });
    fireEvent.drop(input.closest("label")!, { dataTransfer: { files } });
    await waitFor(() => expect(posted).toBe(14));
    expect(screen.getByText(/最多还能添加 14 张产品图/)).toBeInTheDocument();
    expect(screen.getByText(/产品图已达 15 张上限/)).toBeInTheDocument();
  });

  it("已有 15 张产品图和 4 张参考图，拖入一批参考图后粘贴仍只新增一张", async () => {
    const assets = Array.from({ length: 19 }, (_, index) => ({ ...ASSET_FIXTURE, id: "uploaded-" + index,
      role: index < 15 ? "PRODUCT_TRUTH" : "STYLE_REFERENCE", kind: index < 15 ? "PRODUCT" : "REFERENCE" }));
    let posted = 0;
    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ assets }))),
      http.post(`${BASE}/projects/:projectId/assets`, () => {
        posted += 1;
        return HttpResponse.json(ASSET_FIXTURE);
      }),
    );
    renderWorkbench();
    const kinds = await screen.findByRole("group", { name: "素材类型" });
    await userEvent.click(within(kinds).getByRole("button", { name: "参考图" }));
    const files = Array.from({ length: 25 }, (_, i) => new File([String(i)], i + ".png", { type: "image/png" }));
    fireEvent.drop(screen.getByLabelText("上传素材").closest("label")!, { dataTransfer: { files } });
    fireEvent.paste(document.body, { clipboardData: { files } });
    await screen.findByText(/产品图和参考图合计已达 20 张上限/);
    await waitFor(() => expect(posted).toBe(1));
  });

  it("确认删除素材时调用 DELETE /assets/:id", async () => {
    const user = userEvent.setup();
    let deleted: string | null = null;
    server.use(
      http.delete(`${BASE}/assets/:assetId`, ({ params }) => {
        deleted = params.assetId as string;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWorkbench();
    await screen.findByDisplayValue("无线耳机 SPU");
    await user.click(screen.getByRole("button", { name: /^删除素材/ }));
    await user.click(await screen.findByRole("button", { name: "删除" }));
    await waitFor(() => expect(deleted).toBe(ASSET_ID));
  });

  it("粘贴图片时触发上传请求", async () => {
    let posted = 0;
    server.use(
      http.post(`${BASE}/projects/:projectId/assets`, () => {
        posted += 1;
        return HttpResponse.json(ASSET_FIXTURE);
      }),
    );
    renderWorkbench();
    await screen.findByDisplayValue("无线耳机 SPU");

    const file = new File(["img"], "paste.png", { type: "image/png" });
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", { value: { files: [file] } });
    fireEvent(document.body, pasteEvent);

    await waitFor(() => expect(posted).toBe(1));
  });

  it("从资产库选择图片并复制为当前项目素材", async () => {
    const user = userEvent.setup();
    const copies: Record<string, unknown>[] = [];
    server.use(
      http.get(`${BASE}/library-assets`, () =>
        HttpResponse.json({ items: [LIBRARY_ITEM_FIXTURE], nextCursor: null }),
      ),
      http.post(`${BASE}/projects/:projectId/assets/from-library`, async ({ request }) => {
        copies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(ASSET_FIXTURE, { status: 201 });
      }),
    );
    renderWorkbench();
    await screen.findByDisplayValue("无线耳机 SPU");

    await user.click(screen.getByRole("button", { name: "从资产库添加" }));
    await user.click(await screen.findByRole("button", { name: "选择 历史参考图.png" }));
    await user.click(await screen.findByRole("button", { name: "添加 1 张" }));

    await waitFor(() =>
      expect(copies).toEqual([{ itemId: LIBRARY_ITEM_FIXTURE.id, kind: "PRODUCT" }]),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "添加 1 张" })).not.toBeInTheDocument(),
    );
  });
});

describe("工作台 · 左栏编辑", () => {
  it("AI 帮写必须先有产品图，完成后覆盖商品描述并持久化", async () => {
    const user = userEvent.setup();
    const patches: Record<string, unknown>[] = [];
    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload())),
      http.post(`${BASE}/projects/:projectId/copywriting-jobs`, async ({ request }) => {
        expect(await request.json()).toMatchObject({ target: "PRODUCT_DESCRIPTION" });
        return HttpResponse.json({
          id: "copywrite-1", projectId: PROJECT_ID, storyboardItemId: null, type: "COPYWRITE", status: "QUEUED", progress: 0,
          retryable: true, requestFingerprint: "copywrite", providerId: PROVIDER_ID, modelId: "gpt-4o", estimatedCost: null,
          actualCost: null, cancelRequested: false, error: null, createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z",
        }, { status: 202 });
      }),
      http.get(`${BASE}/jobs/:jobId`, ({ params }) => HttpResponse.json({
        id: params.jobId as string, projectId: PROJECT_ID, storyboardItemId: null, type: "COPYWRITE", status: "SUCCEEDED", progress: 100,
        retryable: true, requestFingerprint: "copywrite", providerId: PROVIDER_ID, modelId: "gpt-4o", estimatedCost: null,
        actualCost: null, cancelRequested: false, error: null, createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:01.000Z",
      })),
      http.get(`${BASE}/copywriting-jobs/:jobId/result`, ({ params }) => HttpResponse.json({
        jobId: params.jobId as string, projectId: PROJECT_ID, target: "PRODUCT_DESCRIPTION",
        content: "产品名称：无线耳机\n核心卖点：\n- 入耳佩戴\n适用人群：日常用户\n期望场景：通勤",
        createdAt: "2026-08-01T00:00:01.000Z",
      })),
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        patches.push(await request.json() as Record<string, unknown>);
        return HttpResponse.json(PROJECT_FIXTURE);
      }),
    );
    renderWorkbench();
    const button = await screen.findByRole("button", { name: "AI 帮写商品描述" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect((screen.getByLabelText("商品描述") as HTMLTextAreaElement).value).toContain("产品名称：无线耳机"));
    expect(patches).toContainEqual(expect.objectContaining({ productDescription: expect.stringContaining("核心卖点") }));
  });

  it("没有产品图时禁用两个 AI 帮写按钮", async () => {
    server.use(http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ assets: [] }))));
    renderWorkbench();
    expect(await screen.findByRole("button", { name: "AI 帮写商品描述" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "AI 帮写补充说明" })).toBeDisabled();
  });

  it("选择市场同步保存默认文案语种，允许手动覆盖，切换市场再联动且不改提示词语种", async () => {
    const user = userEvent.setup();
    const patches: Record<string, unknown>[] = [];
    server.use(
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        return HttpResponse.json({ ...PROJECT_FIXTURE, ...body });
      }),
    );
    renderWorkbench();

    const section = await screen.findByRole("button", { name: /市场与创作/ });
    expect(section).toHaveAttribute("aria-expanded", "true");

    await user.click(screen.getByLabelText("目标市场"));
    await user.click(await screen.findByText("美国"));
    await waitFor(() => expect(patches.at(-1)).toEqual({ targetMarket: "UNITED_STATES", copyLanguage: "en-US" }));
    const language = screen.getByLabelText("文案语种");
    expect(language).toHaveValue("英语（美国）");
    fireEvent.change(language, { target: { value: "pt-BR" } });
    fireEvent.blur(language);
    await waitFor(() => expect(patches.at(-1)).toMatchObject({ copyLanguage: "pt-BR" }));
    expect(language).toHaveValue("葡萄牙语（巴西）");
    const market = screen.getByLabelText("目标市场");
    await user.click(market);
    await user.type(market, "俄罗斯");
    await user.click(await screen.findByText("俄罗斯"));
    await waitFor(() => expect(patches.at(-1)).toEqual({ targetMarket: "RUSSIA", copyLanguage: "ru-RU" }));
    expect(language).toHaveValue("俄语");

    await user.click(section);
    expect(section).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("目标市场")).not.toBeInTheDocument();
  });

  it("文案语种显示中文名，选择后仍提交语言代码", async () => {
    const user = userEvent.setup();
    const patches: Record<string, unknown>[] = [];
    let copyLanguage: string | null = "zh-Hans";
    server.use(
      http.get(`${BASE}/projects/:projectId`, () => HttpResponse.json(projectDetailPayload({ copyLanguage }))),
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        if ("copyLanguage" in body) copyLanguage = typeof body.copyLanguage === "string" ? body.copyLanguage : null;
        return HttpResponse.json({ ...PROJECT_FIXTURE, ...body, copyLanguage });
      }),
    );
    renderWorkbench();

    const language = await screen.findByLabelText("文案语种");
    expect(language).toHaveValue("简体中文");
    await user.click(language);
    await user.click(await screen.findByText("英语（美国）"));
    await waitFor(() => expect(patches.at(-1)).toMatchObject({ copyLanguage: "en-US" }));
    expect(language).toHaveValue("英语（美国）");
  });

  it("名称失焦提交，平台与模式点击即提交", async () => {
    const user = userEvent.setup();
    const patches: Record<string, unknown>[] = [];
    server.use(
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        return HttpResponse.json({ ...PROJECT_FIXTURE, ...body });
      }),
    );
    renderWorkbench();

    const nameInput = await screen.findByLabelText("项目名称");
    await user.clear(nameInput);
    await user.type(nameInput, "新名字");
    fireEvent.blur(nameInput);
    await waitFor(() => expect(patches.at(-1)).toMatchObject({ name: "新名字" }));

    await user.click(screen.getByLabelText("目标平台"));
    await user.click(await screen.findByText("亚马逊"));
    await waitFor(() => expect(patches.at(-1)).toMatchObject({ platformTargets: ["AMAZON"] }));

    await user.click(screen.getByLabelText("默认模式"));
    await user.click(await screen.findByText("像素保护 · 保留主体像素"));
    await waitFor(() => expect(patches.at(-1)).toMatchObject({ defaultMode: "PIXEL_PROTECTED" }));
  });

  it("描述失焦保存，推理模型下拉不含生图模型且切换即 PATCH", async () => {
    const user = userEvent.setup();
    const patches: Record<string, unknown>[] = [];
    server.use(
      http.patch(`${BASE}/projects/:projectId`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        return HttpResponse.json({ ...PROJECT_FIXTURE, ...body });
      }),
      http.get(`${BASE}/providers`, () =>
        HttpResponse.json({
          items: [
            {
              ...PROVIDER_FIXTURE,
              models: [
                ...PROVIDER_FIXTURE.models,
                { id: "claude-sonnet", supportsVision: true, supportsTools: true, supportsStructuredOutput: true, imageApiKind: null },
              ],
            },
          ],
          nextCursor: null,
        }),
      ),
    );
    renderWorkbench();

    const textarea = await screen.findByLabelText("商品描述");
    await user.clear(textarea);
    await user.type(textarea, "不锈钢保温杯");
    fireEvent.blur(textarea);
    await waitFor(() => expect(patches.at(-1)).toMatchObject({ productDescription: "不锈钢保温杯" }));

    const combobox = screen.getByLabelText("推理模型");
    await user.click(combobox);
    await waitFor(() => {
      const optionTitles = Array.from(document.querySelectorAll(".ant-select-item-option")).map(
        (node) => node.getAttribute("title") ?? node.textContent,
      );
      expect(optionTitles).toContain("OpenAI 官方 / claude-sonnet");
      expect(optionTitles).not.toContain("OpenAI 官方 / gpt-image-1");
    });
    const next = await screen.findByText("OpenAI 官方 / claude-sonnet");

    await user.click(next);
    await waitFor(() =>
      expect(patches.at(-1)).toMatchObject({ reasoningModel: { providerId: PROVIDER_ID, modelId: "claude-sonnet" } }),
    );
  });
});

describe("工作台 · 左栏收缩", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("收起后隐藏配置表单并显示窄栏，再次点击恢复", async () => {
    const user = userEvent.setup();
    renderWorkbench();
    expect(await screen.findByLabelText("项目名称")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "收起配置面板" })).toHaveAttribute("aria-expanded", "true");

    await user.click(screen.getByRole("button", { name: "收起配置面板" }));
    expect(screen.queryByLabelText("项目名称")).not.toBeInTheDocument();
    expect(screen.getByText("配置面板")).toBeInTheDocument();

    const expandButtons = await screen.findAllByRole("button", { name: "展开配置面板" });
    await user.click(expandButtons[0]!);
    expect(await screen.findByLabelText("项目名称")).toBeInTheDocument();
  });

  it("收缩状态写入 localStorage，重新渲染后保持", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWorkbench();
    await screen.findByLabelText("项目名称");
    await user.click(screen.getByRole("button", { name: "收起配置面板" }));
    expect(localStorage.getItem("ecomgen.workspace.sidebarCollapsed")).toBe("1");
    unmount();

    renderWorkbench();
    expect((await screen.findAllByRole("button", { name: "展开配置面板" })).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("项目名称")).not.toBeInTheDocument();
  });
});

  it("小红书图文入口自动填充并显示各输入框 AI 帮写入口", async () => {
    localStorage.clear();
    renderWorkbench("setup&xiaohongshu=1&autofill=1");

    expect(await screen.findByRole("heading", { name: "小红书图文" })).toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("已自动帮您填写");
    expect((screen.getByLabelText("图文计划与大纲叙述") as HTMLTextAreaElement).value).toContain("无线耳机 SPU");
    expect(screen.getByRole("button", { name: "AI 帮写图文计划" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AI 帮写标题" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AI 帮写正文" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "AI 帮写 Tag" })).toBeInTheDocument();
    expect(screen.getByText("商品全景")).toBeInTheDocument();
    expect((screen.getByLabelText("发布标题") as HTMLInputElement).value).not.toContain("秋冬");
  });

  it("独立应用穿搭标题、话题和封面，恢复大纲且 AI 结果不覆盖编辑中的正文", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    let planned: unknown;
    let written: unknown;
    server.use(
      http.post(BASE + "/projects/:id/planning-jobs", async ({ request }) => {
        planned = await request.json();
        return HttpResponse.json(PLAN_JOB_FIXTURE);
      }),
      http.post(BASE + "/projects/:id/copywriting-jobs", async ({ request }) => {
        written = await request.json();
        return HttpResponse.json(COPYWRITING_JOB_FIXTURE);
      }),
      http.get(BASE + "/jobs/:id", () => HttpResponse.json({ ...COPYWRITING_JOB_FIXTURE, status: "SUCCEEDED" })),
      http.get(BASE + "/copywriting-jobs/:id/result", () => HttpResponse.json({
        target: "XIAOHONGSHU", content: JSON.stringify({ title: "这件搭起来好看～", body: "另一份文案", tags: ["搭配", "日常", "随拍"] }),
      })),
    );
    const view = renderWorkbench("setup&xiaohongshu=1&case=wardrobe&autofill=1");
    fireEvent.change(await screen.findByLabelText("发布正文"), { target: { value: "自己的正文" } });
    fireEvent.change(screen.getByLabelText("已核实单品词"), { target: { value: "开衫" } });
    await user.click(screen.getByRole("button", { name: "今天就穿开衫～" }));
    await user.click(screen.getByRole("button", { name: "#开衫" }));
    expect(screen.getByRole("button", { name: "#开衫" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "暖棕大字" }));
    fireEvent.change(screen.getByLabelText("封面短句"), { target: { value: "今天的搭配" } });
    await user.click(screen.getByRole("button", { name: "下移第 1 页" }));
    await user.click(screen.getByRole("button", { name: "增加页面" }));
    view.unmount();
    renderWorkbench("setup&xiaohongshu=1&autofill=1");
    expect(await screen.findByLabelText("发布标题")).toHaveValue("今天就穿开衫～");
    expect(screen.getByLabelText("发布正文")).toHaveValue("自己的正文");
    await user.click(screen.getByRole("button", { name: "先看分镜" }));
    await waitFor(() => expect(planned).toMatchObject({
      referenceSeries: { autoGenerate: false, family: "APPAREL", shotIds: ["full", "cover", "half", "phone", "lifestyle", "front"],
        socialCard: { pageCount: 6, photoDirection: "MIRROR", coverTitle: "今天的搭配", coverStyle: "WARM" } },
    }));
    expect(written).toBeUndefined();
    await waitFor(() => expect(screen.getByRole("button", { name: "AI 帮写标题" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "AI 帮写标题" }));
    const accept = await screen.findByRole("button", { name: "采用候选" });
    expect(written).toMatchObject({ target: "XIAOHONGSHU", socialSources: [{ assetId: ASSET_ID, role: "PRODUCT" }], userInstruction: expect.stringContaining("口语短句") });
    expect(JSON.stringify(written)).not.toContain("标签方向");
    expect(screen.getByLabelText("发布标题")).toHaveValue("今天就穿开衫～");
    await user.click(accept);
    expect(screen.getByLabelText("发布标题")).toHaveValue("这件搭起来好看～");
    expect(screen.getByLabelText("发布正文")).toHaveValue("自己的正文");
    expect(screen.getByLabelText("Tag 4")).toHaveValue("开衫");
    localStorage.clear();
  });
