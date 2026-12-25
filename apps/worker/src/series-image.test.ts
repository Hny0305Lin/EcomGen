import { describe, expect, it } from "vitest";
import sharp from "sharp";
import type { SeriesShot } from "@ecomgen/contracts";
import { seriesPrompt, renderSocialCard } from "./series-image.js";

function shot(shotId: string, inputs: SeriesShot["inputs"] = []): SeriesShot {
  return {
    planJobId: "plan-job",
    shotId,
    intent: "",
    execution: "GENERATE",
    inputs,
    annotations: [],
    background: "#F1F1F1",
    contentChannel: false,
  };
}

describe("seriesPrompt", () => {
  it("上身镜头加入真实商业摄影细节，并保留模特参考的身份优先级", () => {
    const prompt = seriesPrompt("半身构图，保留商品轮廓。", shot("half", [{ assetId: "model-portrait", role: "MODEL" }]), false);

    expect(prompt).toContain("authorized adult model identity only; ignore clothing");
    expect(prompt).toContain("自然五官比例、轻微左右不对称");
    expect(prompt).toContain("保留真实肤色");
    expect(prompt).toContain("避免蜡感或塑料皮肤");
    expect(prompt).toContain("准确保留同款商品");
  });

  it("无人物的商品正面镜头不注入人像肤质指令", () => {
    const prompt = seriesPrompt("正视展示商品。", shot("front", [{ assetId: "product-front", role: "FRONT" }]), false);

    expect(prompt).toContain("准确保留同款商品");
    expect(prompt).not.toContain("自然五官比例");
    expect(prompt).not.toContain("skin texture");
  });

  it("结构判断图只允许把用户标注作为短标签，禁止扩写购买或材质承诺", () => {
    const prompt = seriesPrompt("展示领口和袖口结构。", {
      ...shot("structure", [{ assetId: "product-front", role: "FRONT" }]),
      annotations: [
        { assetId: "product-front", label: "领口包边", x: 0.4, y: 0.3 },
        { assetId: "product-front", label: "袖口松紧", x: 0.7, y: 0.4 },
      ],
    }, false);

    expect(prompt).toContain("领口包边、袖口松紧");
    expect(prompt).toContain("不要添加材质、尺码、质量或购买承诺");
  });
});

describe("social card rendering", () => {
  it("保留项目的竖版画风但不将镜前人物和封面用光带入商品细节", () => {
    const plan = { family: "APPAREL", socialCard: { system: "SWISS", theme: "MOSS", pageCount: 3, coverStyle: "NEON", photoDirection: "MIRROR" } } as const;
    const cover = seriesPrompt("封面", shot("cover"), false, plan);
    expect(cover).toContain("镜前穿搭");
    expect(cover).toContain("玫红霓虹");
    const detail = seriesPrompt("原图近看", shot("macro"), false, plan);
    expect(detail).toContain("3:4");
    expect(detail).not.toMatch(/镜前穿搭|玫红霓虹|自然五官比例/);
    const product = seriesPrompt("全景", shot("full"), false, { family: "GENERAL", socialCard: { ...plan.socialCard, photoDirection: undefined } });
    expect(product).toContain("商品静物");
    expect(product).not.toContain("自然五官比例");
    expect(product).toContain("画面如有模特，必须为成年人");
    expect(product).not.toContain("画面仅使用成人模特");
  });

  it.each([undefined, "PHOTO", "WARM", "NEON", "HAND"] as const)("%s 排版不得遮住原图或丢失页码", async style => {
    const photo = await sharp({ create: { width: 480, height: 640, channels: 3, background: "#d6324c" } }).png().toBuffer();
    const render = (page: number) => renderSocialCard(photo, "#FAF7F0", "衣橱 & <今日>", page, 5, true, "EDITORIAL", "cover", style);
    const png = await render(2);
    const pixel = await sharp(png).extract({ left: 540, top: 720, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    expect(pixel.toString("hex")).toBe("d6324c");
    const footer = (buffer: Buffer) => sharp(buffer).extract({ left: 750, top: 1320, width: 330, height: 120 }).png().toBuffer();
    expect((await footer(png)).equals(await footer(await render(1)))).toBe(false);
  });

  it("renders the AI demonstration marker on a 1080×1440 sheet", async () => {
    const source = await sharp({ create: { width: 800, height: 1200, channels: 3, background: "#c3a5aa" } }).png().toBuffer();
    const rendered = await renderSocialCard(source, "#FAF7F0", "镜前穿搭示意", 1, 5, true);
    const { width, height } = await sharp(rendered).metadata();
    expect(width).toBe(1080);
    expect(height).toBe(1440);
    expect(await sharp(rendered).png().toBuffer()).toEqual(rendered);
  });
});
