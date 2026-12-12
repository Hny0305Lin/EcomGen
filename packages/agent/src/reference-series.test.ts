import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  systemPrompt: "",
  prompt: "",
  response: "",
}));

vi.mock("@earendil-works/pi-agent-core", () => ({
  Agent: class {
    public state = { messages: [] as Array<{ role: string; content: Array<{ type: string; text?: string }> }>, errorMessage: undefined as string | undefined };

    public constructor(options: { initialState?: { systemPrompt?: string } }) {
      captured.systemPrompt = options.initialState?.systemPrompt ?? "";
    }

    public async prompt(message: string): Promise<void> {
      captured.prompt = message;
      this.state.messages = [{ role: "assistant", content: [{ type: "text", text: captured.response }] }];
    }
  },
}));

vi.mock("@earendil-works/pi-ai/api/openai-completions.lazy", () => ({
  openAICompletionsApi: () => ({ stream: vi.fn() }),
}));

import { defaultSeriesShotIds, SERIES_SHOTS } from "@ecomgen/contracts";
import { planReferenceSeries } from "./reference-series.js";

const model = {
  id: "model", name: "model", api: "openai-completions", provider: "provider" as never,
  baseUrl: "https://custom-gateway.example/v1", reasoning: true, input: ["text", "image"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128_000, maxTokens: 8_000,
  compat: { maxTokensField: "max_tokens", thinkingFormat: "qwen", supportsDeveloperRole: false },
} as never;

const baseInput = {
  model,
  apiKey: "secret",
  market: { platformTargets: ["TAOBAO"] as const, targetMarket: null, copyLanguage: null, promptLanguage: "CHINESE" as const, productCategory: "女装" },
  promptLanguage: "CHINESE" as const,
  instruction: "保持同一位成人模特",
  description: null,
  verifiedFacts: [],
  prohibitedClaims: [],
  brandGuidelines: {},
  choices: [SERIES_SHOTS.find((shot) => shot.id === "half")!],
  sources: [{ role: "PRODUCT" as const, name: "商品正面.png" }],
};

beforeEach(() => {
  captured.systemPrompt = "";
  captured.prompt = "";
  captured.response = JSON.stringify({
    style: "natural studio photography",
    background: "#F1F1F1",
    conflict: false,
    modelIdentity: "28 岁成年女性，深棕色齐肩自然卷发，保留轻微雀斑和自然肤色。",
    shots: [{ id: "half", prompt: "腰部以上正面构图，柔和侧光。", ratio: "3:4" }],
  });
});

describe("planReferenceSeries model identity", () => {
  it("固定一段共享的成年模特外观描述，供本批每个上身镜头复用", async () => {
    const result = await planReferenceSeries(baseInput);

    expect(captured.systemPrompt).toContain("fixed modelIdentity sentence");
    expect(captured.prompt).toContain('"role":"PRODUCT"');
    expect(result.modelIdentity).toContain("28 岁成年女性");
    expect(result.shots[0]?.id).toBe("half");
  });

  it("缺少共享人物描述时拒绝规划结果，避免静默退回空泛人物提示词", async () => {
    captured.response = JSON.stringify({
      style: "natural studio photography", background: "#F1F1F1", conflict: false,
      shots: [{ id: "half", prompt: "半身人像。", ratio: "3:4" }],
    });

    await expect(planReferenceSeries(baseInput)).rejects.toThrow("没有返回可用的分镜");
  });

  it("按固定配置名称归一 AI 建议并过滤语义重复和未授权建议", async () => {
    captured.response = JSON.stringify({
      style: "自然棚拍", background: "#F1F1F1", conflict: false,
      modelIdentity: "",
      shots: [
        { id: "商品正面图", prompt: "展示商品正面。", ratio: "3:4" },
        { id: "front", prompt: "重复的正面建议。", ratio: "3:4" },
        { id: "额外商品角度", prompt: "新增角度。", ratio: "3:4" },
      ],
    });
    const choices = [SERIES_SHOTS.find((shot) => shot.id === "front")!, SERIES_SHOTS.find((shot) => shot.id === "back")!];

    const result = await planReferenceSeries({ ...baseInput, choices });

    expect(result.shots.map((shot) => shot.id)).toEqual(["front", "back"]);
    expect(result.shots[0]?.prompt).toBe("展示商品正面。");
    expect(result.shots[1]?.prompt).toContain("背视");
  });

  it("将手机或眼罩遮脸的描述归一到固定分镜并过滤重复建议", async () => {
    captured.response = JSON.stringify({
      style: "自然生活摄影", background: "#F1F1F1", conflict: false,
      modelIdentity: "",
      shots: [
        { id: "用眼罩或者手机挡着脸的这种", prompt: "手机遮脸自拍构图。", ratio: "3:4" },
        { id: "face-obscured", prompt: "眼罩遮脸自拍构图。", ratio: "3:4" },
      ],
    });
    const choice = SERIES_SHOTS.find((shot) => shot.id === "face-obscured")!;

    const result = await planReferenceSeries({ ...baseInput, choices: [choice] });

    expect(result.shots.map((shot) => shot.id)).toEqual(["face-obscured"]);
    expect(result.shots[0]?.id).toBe(choice.id);
  });

  it("保留现有第十二个分镜，并允许用户明确缩小本次生成范围", async () => {
    const ids = defaultSeriesShotIds("APPAREL");
    expect(ids).toHaveLength(13);
    expect(SERIES_SHOTS.find((shot) => shot.id === "detail-2")?.label).toBe("细节说明二");
    expect(SERIES_SHOTS.find((shot) => shot.id === "face-obscured")?.label).toBe("眼罩或手机遮脸风");
    expect(defaultSeriesShotIds("GENERAL")).not.toContain("face-obscured");
    expect(defaultSeriesShotIds("GENERAL").every((id) => {
      const shot = SERIES_SHOTS.find((entry) => entry.id === id);
      return Boolean(shot && (!shot.model || shot.id === "cover"));
    })).toBe(true);
    captured.response = JSON.stringify({
      style: "自然棚拍", background: "#F1F1F1", conflict: false,
      modelIdentity: "",
      shots: [{ id: "front", prompt: "展示商品正面。", ratio: "3:4" }],
    });

    const result = await planReferenceSeries({
      ...baseInput,
      instruction: "只生成商品正面，背景浅灰",
      choices: [SERIES_SHOTS.find((shot) => shot.id === "front")!, SERIES_SHOTS.find((shot) => shot.id === "back")!],
    });

    expect(result.shots.map((shot) => shot.id)).toEqual(["front"]);
  });
});
