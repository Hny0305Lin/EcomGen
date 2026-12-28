import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { suiteFixtures } from "../../test/msw/fixtures";
import { BASE, suiteStore, suitesResponse } from "../../test/msw/handlers";
import { server } from "../../test/msw/server";
import { renderWithProviders } from "../../test/render";
import { SuitePickerDialog } from "./SuitePickerDialog";
import { SuitePromptEditor } from "./SuitePromptEditor";

const FIXTURE_COUNT = 45;

describe("套图分镜提示词", () => {
  const sample = suiteFixtures(1)[0]!;
  const suite = {
    ...sample,
    styleLock: { lockText: "保持自然光" },
    shots: sample.shots.map((shot) => ({ ...shot, promptTemplate: shot.displayName + " {product}", assetType: sample.id + "::" + shot.shotId })),
  };

  it("修改多个分镜，拒绝空提示词，保存后保持原套图的风格和分镜顺序", async () => {
    const suiteId = "custom-suite-edit";
    const body = {};
    const close = vi.fn();
    server.use(
      http.get(BASE + "/suites/" + suiteId, () => HttpResponse.json({ ...suite, id: suiteId, origin: "user", createdAt: "2026-12-28T01:02:03Z" })),
      http.patch(BASE + "/suites/" + suiteId, async ({ request }) => {
        Object.assign(body, await request.json());
        return HttpResponse.json({ ...body, id: suiteId, origin: "user" });
      }),
    );
    renderWithProviders(<SuitePromptEditor suiteId={suiteId} selected={[]} onChange={vi.fn()} onClose={close} />);
    const field = await screen.findByRole("textbox", { name: "主图 001提示词" });
    const save = screen.getByRole("button", { name: "保存提示词" });
    fireEvent.change(field, { target: { value: "   " } });
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: "光线柔和 {product}" } });
    fireEvent.click(screen.getByRole("button", { name: /细节 001/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "侧面微距" } });
    fireEvent.click(save);
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(body).toMatchObject({
      styleLock: suite.styleLock,
      shots: [{ shotId: "shot-01", promptTemplate: "光线柔和 {product}" }, { shotId: "shot-02", promptTemplate: "侧面微距" }],
    });
  });

  it("内置套图另存时移除旧标识，只替换已选分镜且不改变跨套顺序", async () => {
    const copyId = "custom-suite-copy";
    const onChange = vi.fn();
    const body = {};
    server.use(
      http.get(BASE + "/suites/" + suite.id, () => HttpResponse.json(suite)),
      http.post(BASE + "/suites", async ({ request }) => {
        Object.assign(body, await request.json());
        return HttpResponse.json({ ...body, id: copyId, origin: "user" }, { status: 201 });
      }),
    );
    renderWithProviders(<SuitePromptEditor suiteId={suite.id} selected={["other::hero", suite.id + "::shot-02"]} onChange={onChange} onClose={vi.fn()} />);
    fireEvent.change(await screen.findByRole("textbox", { name: "细节 001提示词" }), { target: { value: "微距拍摄" } });
    fireEvent.click(screen.getByRole("button", { name: "另存为副本" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(["other::hero", copyId + "::shot-02"]));
    expect(body).not.toHaveProperty("id");
    expect(body).not.toHaveProperty("shots.0.assetType");
    expect(body).toMatchObject({ shots: [{ promptTemplate: suite.shots[0]!.promptTemplate }, { promptTemplate: "微距拍摄" }] });
  });
});

/**
 * 受控宿主：value/onChange 与真实调用方一致，由外部持有选择结果。
 * jsdom 没有布局引擎，react-virtuoso 量不出高度因而不会挂载卡片节点，
 * 所以这里断言的是数据层契约（按页请求、服务端筛选、全库计数）；
 * 卡片数量随滚动有界收敛属于渲染层结论，由浏览器复测承担。
 */
function Host() {
  const [value, setValue] = useState<string[]>([]);
  return <SuitePickerDialog open value={value} onChange={setValue} onClose={() => {}} />;
}

/** antd Segmented 的真实 radio 被隐藏且 pointer-events: none，user-event 会拒绝点击，直接派发 click。 */
function pickOrigin(name: RegExp): void {
  fireEvent.click(screen.getByRole("radio", { name }));
}

describe("SuitePickerDialog 分页与筛选", () => {
  const requests: string[] = [];

  beforeEach(() => {
    suiteStore.push(...suiteFixtures(FIXTURE_COUNT));
    requests.length = 0;
    server.use(
      // 品类导航来自 taxonomy 接口，夹具按两个 L1 覆盖
      http.get(`${BASE}/suite-categories`, () =>
        HttpResponse.json({ l1: ["护肤个护", "食品饮料"], l2: { 护肤个护: ["面部护理"], 食品饮料: ["休闲零食"] } }),
      ),
      http.get(`${BASE}/suites`, ({ request }) => {
        requests.push(request.url);
        return HttpResponse.json(suitesResponse(new URL(request.url).searchParams));
      }),
    );
  });

  it("首屏只取一页，并把分页与检索参数交给服务端", async () => {
    renderWithProviders(<Host />);
    expect(await screen.findByRole("button", { name: /全部\s*45/ })).toBeInTheDocument();

    expect(requests).toHaveLength(1);
    const first = new URL(requests[0]!);
    expect(first.searchParams.get("limit")).toBe("40");
    expect(first.searchParams.get("cursor")).toBeNull();
    expect(first.searchParams.get("q")).toBeNull();
  });

  it("左侧导航按全库口径显示计数，切换品类只改变请求范围", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Host />);
    expect(await screen.findByRole("button", { name: /全部\s*45/ })).toBeInTheDocument();

    // 夹具按奇偶交替分配两个 L1
    expect(screen.getByRole("button", { name: /护肤个护\s*23/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /食品饮料\s*22/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /食品饮料\s*22/ }));
    await waitFor(() => expect(requests.some((url) => new URL(url).searchParams.get("l1") === "食品饮料")).toBe(true));

    // 筛选后的导航计数仍是全库统计，不能跟着筛选变化
    expect(screen.getByRole("button", { name: /全部\s*45/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /护肤个护\s*23/ })).toBeInTheDocument();
  });

  it("搜索防抖后以 q 参数请求服务端，不做本地全量过滤", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Host />);
    expect(await screen.findByRole("button", { name: /全部\s*45/ })).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "搜索套图" }), "叶子 007");
    await waitFor(() => expect(requests.some((url) => new URL(url).searchParams.get("q") === "叶子 007")).toBe(true));

    // 搜索不改变全库计数
    expect(screen.getByRole("button", { name: /全部\s*45/ })).toBeInTheDocument();
  });

  it("按来源筛选只请求该来源的套图，并把品类计数换成该来源的库存", async () => {
    renderWithProviders(<Host />);
    expect(await screen.findByRole("button", { name: /全部\s*45/ })).toBeInTheDocument();

    // 夹具里的来源与品类交错分布，来源选项上的计数来自全库统计
    pickOrigin(/导入\s*22/);

    await waitFor(() => expect(requests.some((url) => new URL(url).searchParams.get("origin") === "user")).toBe(true));
    expect(await screen.findByRole("button", { name: /全部\s*22/ })).toBeInTheDocument();
    // 品类计数换成导入区间的库存：两个品类各 11 套，与全库口径的 23/22 不同
    expect(screen.getByRole("button", { name: /护肤个护\s*11/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /食品饮料\s*11/ })).toBeInTheDocument();

    pickOrigin(/内置\s*23/);
    await waitFor(() => expect(requests.some((url) => new URL(url).searchParams.get("origin") === "builtin")).toBe(true));
    expect(await screen.findByRole("button", { name: /全部\s*23/ })).toBeInTheDocument();
  });

  it("切换来源后清空已选品类，避免停留在新来源下没有内容的品类里", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Host />);
    expect(await screen.findByRole("button", { name: /食品饮料\s*22/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /食品饮料\s*22/ }));
    await waitFor(() => expect(requests.some((url) => new URL(url).searchParams.get("l1") === "食品饮料")).toBe(true));

    pickOrigin(/导入\s*22/);
    await waitFor(() => {
      const scoped = requests.filter((url) => new URL(url).searchParams.get("origin") === "user");
      expect(scoped.length).toBeGreaterThan(0);
      expect(scoped.every((url) => new URL(url).searchParams.get("l1") === null)).toBe(true);
    });
  });
});
