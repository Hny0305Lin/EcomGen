import { afterEach, describe, expect, it, vi } from "vitest";

import { highInputFidelityForOpenAiImageModel, imageEditCapabilitiesFor, OpenAiCompatibleImageProvider, sniffImageMimeType } from "./openai-compatible.js";

describe("OpenAI-compatible image editing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps source image first and sends references, mask, operation and fidelity", async () => {
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      request = init;
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }));

    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await provider.editImage({
      model: "image-model",
      prompt: "replace the background",
      operation: "NATURAL_FUSION",
      inputFidelity: "high",
      sourceImage: { data: Buffer.from("source"), filename: "source.png", mimeType: "image/png" },
      referenceImages: [
        { data: Buffer.from("reference-1"), filename: "reference-1.png", mimeType: "image/png" },
        { data: Buffer.from("reference-2"), filename: "reference-2.png", mimeType: "image/png" }
      ],
      mask: { data: Buffer.from("mask"), filename: "mask.png", mimeType: "image/png" }
    });

    expect(request?.method).toBe("POST");
    expect(new Headers(request?.headers).get("Idempotency-Key")).toBeNull();
    const body = request?.body as FormData;
    expect(body.get("operation")).toBe("NATURAL_FUSION");
    expect(body.get("input_fidelity")).toBe("high");
    expect((body.getAll("image") as File[]).map((file) => file.name)).toEqual(["source.png", "reference-1.png", "reference-2.png"]);
    expect((body.get("mask") as File).name).toBe("mask.png");
  });

  it("sends a stable idempotency key for generation retries", async () => {
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      request = init;
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 });
    }));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await provider.generate({ model: "image-model", prompt: "cup", idempotencyKey: "generation-key-1" });
    expect(new Headers(request?.headers).get("Idempotency-Key")).toBe("generation-key-1");
  });

  it("forwards high input fidelity when generating from product images", async () => {
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      request = init;
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 });
    }));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await provider.generate({
      model: "gpt-image-1",
      prompt: "Use the supplied product image.",
      inputFidelity: highInputFidelityForOpenAiImageModel("gpt-image-1"),
      images: [{ data: Buffer.from("product"), filename: "product.png", mimeType: "image/png" }],
    });
    expect((request?.body as FormData).get("input_fidelity")).toBe("high");
    expect(highInputFidelityForOpenAiImageModel("gpt-image-2")).toBeUndefined();
    expect(highInputFidelityForOpenAiImageModel("third-party-image")).toBeUndefined();
  });

  it("does not upload a mask for unmasked edits", async () => {
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      request = init;
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 });
    }));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await provider.editImage({ model: "image-model", prompt: "edit the target", operation: "NATURAL_FUSION", sourceImage: { data: Buffer.from("source"), filename: "source.png", mimeType: "image/png" } });
    expect((request?.body as FormData).get("mask")).toBeNull();
  });

  it("透明底要求同时下发 background 与 output_format，未要求时不带这两个字段", async () => {
    const requests: RequestInit[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      requests.push(init!);
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 });
    }));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });

    // JSON 生成路径
    await provider.generate({ model: "gpt-image-1.5", prompt: "pattern", background: "transparent", outputFormat: "png" });
    expect(JSON.parse(requests[0]!.body as string)).toMatchObject({ background: "transparent", output_format: "png" });
    // 多部分编辑路径：编辑后仍要保住源花型的 alpha
    await provider.editImage({
      model: "gpt-image-1.5",
      prompt: "variant",
      operation: "NATURAL_FUSION",
      sourceImage: { data: Buffer.from("source"), filename: "pattern.png", mimeType: "image/png" },
      background: "transparent",
      outputFormat: "png"
    });
    const editBody = requests[1]!.body as FormData;
    expect(editBody.get("background")).toBe("transparent");
    expect(editBody.get("output_format")).toBe("png");

    // 默认请求保持原样：第三方兼容端点不认这两个参数，多发可能让整次调用失败。
    await provider.generate({ model: "image-model", prompt: "cup" });
    const defaultBody = JSON.parse(requests[2]!.body as string) as Record<string, unknown>;
    expect(defaultBody).not.toHaveProperty("background");
    expect(defaultBody).not.toHaveProperty("output_format");
  });

  it("derives edit capabilities from the selected image API adapter", () => {
    const imageModel = { supportsVision: true, supportsThinking: false, supportsTools: false, supportsStructuredOutput: false, imageApiKind: "openai_images" as const };
    const textModel = { ...imageModel, imageApiKind: null };
    expect(imageEditCapabilitiesFor(imageModel)).toMatchObject({
      supportsMaskEdit: true,
      supportsUnmaskedEdit: true,
      supportsMultiReference: true,
      supportsOutpaint: true,
      supportsInputFidelity: true,
      supportsNaturalBlend: true
    });
    expect(imageEditCapabilitiesFor(textModel)).toBeNull();
  });

  it("对瞬时 5xx 重试一次后成功", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("provider busy", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    const result = await provider.generate({ model: "image-model", prompt: "cup", idempotencyKey: "key-1" });
    expect(result.mimeType).toBe("image/png");
    expect(fetchMock.mock.calls.map(([, init]) => new Headers(init.headers).get("Idempotency-Key"))).toEqual(["key-1", "key-1"]);
  });

  it("Seedream 参考图请求已无可用上游时保留原始错误，手动重试用新任务的键", async () => {
    const failure = JSON.stringify({ error: { code: "upstream_exhausted", message: "暂无可用的模型服务，请稍后重试" }, gateway_request_id: "request-1" });
    const fetchMock = vi.fn(async (_url: URL, init: RequestInit) => {
      const key = new Headers(init.headers).get("Idempotency-Key");
      if (key === "job-2") return Response.json({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] });
      return new Response(failure, { status: 503 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    const input = { model: "seedream-5-5", prompt: "人台", images: [{ data: Buffer.from("product"), filename: "product.jpg", mimeType: "image/jpeg" }] };
    await expect(provider.generate({ ...input, idempotencyKey: "job-1" })).rejects.toMatchObject({ status: 503, message: failure });
    await expect(provider.generate({ ...input, idempotencyKey: "job-2" })).resolves.toMatchObject({ image: Buffer.from("generated") });
    expect(fetchMock.mock.calls.map(([url, init]) => [url.pathname, new Headers(init.headers).get("Idempotency-Key")])).toEqual([
      ["/v1/images/edits", "job-1"], ["/v1/images/edits", "job-2"],
    ]);
  });

  it.each(["idempotent_terminal_state", "idempotent_request_mismatch"])("同键重试遇到 409 %s 时仅终态回放保留首次失败", async (code) => {
    const conflict = JSON.stringify({ error: { code, message: "请求冲突" } });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("upstream unavailable", { status: 502 }))
      .mockResolvedValueOnce(new Response(conflict, { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await expect(provider.generate({ model: "seedream-5-5", prompt: "cup", idempotencyKey: "job-1" })).rejects.toMatchObject(
      code === "idempotent_terminal_state" ? { status: 502, message: "upstream unavailable" } : { status: 409, message: conflict },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("网络失败重试一次，非瞬时 4xx 不重试", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response("bad request", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await expect(provider.generate({ model: "image-model", prompt: "cup" })).rejects.toThrow("bad request");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("瞬时错误连续出现时按上限重试后抛出", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await expect(provider.generate({ model: "image-model", prompt: "cup" })).rejects.toThrow("fetch failed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

/** 构造按 name 判定瞬时性的错误，复现 AbortSignal 的两种中断来源。 */
function namedError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** 只接受连接、永不返回的 fetch 替身，用于验证在途请求能否被取消中断。 */
function hangingFetch(): { fetchMock: ReturnType<typeof vi.fn>; captured: () => AbortSignal | undefined } {
  let signal: AbortSignal | undefined;
  const fetchMock = vi.fn(async (_url: URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return await new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal?.reason), { once: true });
    });
  });
  return { fetchMock, captured: () => signal };
}

describe("生图请求的取消传播", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("取消中断在途生成请求，且不再重发付费请求", async () => {
    const { fetchMock, captured } = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    const pending = provider.generate({ model: "image-model", prompt: "cup", idempotencyKey: "key-1", signal: controller.signal });
    const reason = new Error("cancelled-by-user");
    controller.abort(reason);
    await expect(pending).rejects.toThrow("cancelled-by-user");
    // 请求信号确实被传给了 fetch，且随调用方取消而中断。
    expect(captured()?.aborted).toBe(true);
    // 重发一次就是再付一次费：取消后必须停在一次请求上。
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("AbortError 不再被当作瞬时错误重试", async () => {
    const fetchMock = vi.fn().mockRejectedValue(namedError("AbortError", "The operation was aborted."));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await expect(provider.generate({ model: "image-model", prompt: "cup" })).rejects.toThrow("The operation was aborted.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("取消原因无论叫什么名字都不会被重试", async () => {
    // AbortError 已从瞬时错误白名单移除；TimeoutError 仍是瞬时错误，只能靠"调用方已取消"
    // 这一判断拦住——取消与超时同时逼近时若不拦住，取消就会再发一次已计费的请求。
    for (const name of ["AbortError", "TimeoutError"]) {
      const controller = new AbortController();
      const { fetchMock } = hangingFetch();
      vi.stubGlobal("fetch", fetchMock);
      const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
      const pending = provider.generate({ model: "image-model", prompt: "cup", signal: controller.signal });
      controller.abort(namedError(name, "cancelled"));
      await expect(pending).rejects.toThrow("cancelled");
      expect(fetchMock, `${name} 取消后仍重发了上游请求`).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    }
  });

  it("超时仍按瞬时错误重试一次", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(namedError("TimeoutError", "The operation was aborted due to timeout"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await expect(provider.generate({ model: "image-model", prompt: "cup" })).resolves.toMatchObject({ mimeType: "image/png" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("下载 Provider 返回的图片 URL 时同样传入中断信号", async () => {
    let downloadSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (url: URL | string, init?: RequestInit) => {
      if (String(url).includes("cdn.example.test")) {
        downloadSignal = init?.signal ?? undefined;
        return new Response(Buffer.from("downloaded"), { status: 200, headers: { "content-type": "image/webp" } });
      }
      return new Response(JSON.stringify({ data: [{ url: "https://cdn.example.test/image.webp" }] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    const result = await provider.generate({ model: "image-model", prompt: "cup", signal: new AbortController().signal });
    expect(result.mimeType).toBe("image/webp");
    // 修复前该下载既无超时也无取消，可能永久挂起。
    expect(downloadSignal).toBeDefined();
    expect(downloadSignal?.aborted).toBe(false);
  });
});

describe("生图响应格式识别与 Seedream 域参数", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["url", "b64_json"])("直接解码 %s 里的图片 data URI，不发起下载", async (field) => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ id: "task", data: [{ [field]: `data:image/png;base64,${jpeg.toString("base64")}` }] }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "test" });
    await expect(provider.generate({ model: "image-model", prompt: "cup" })).resolves.toMatchObject({ image: jpeg, mimeType: "image/jpeg", providerTaskId: "task" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("无效内嵌图直接报错，不发起下载或重新生图", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ url: "data:image/png;base64,invalid" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "test" });
    await expect(provider.generate({ model: "image-model", prompt: "cup" })).rejects.toThrow("内嵌图片");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("b64 响应按字节签名识别 JPEG，不再一律标成 PNG", async () => {
    // Seedream 的 b64_json 实际返回 JPEG 字节；修复前被硬编码标注为 image/png，
    // 落盘扩展名与 API 回传 Content-Type 随之失真。
    const jpegBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 0x11)]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [{ b64_json: jpegBytes.toString("base64") }] }), { status: 200 })));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await expect(provider.generate({ model: "doubao-seedream-4-0-250828", prompt: "cup" })).resolves.toMatchObject({ mimeType: "image/jpeg" });
  });

  it("watermark 仅在调用方提供时下发", async () => {
    let requestBody: string | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      requestBody = init?.body as string;
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 });
    }));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await provider.generate({ model: "doubao-seedream-4-0-250828", prompt: "cup", watermark: false });
    expect(JSON.parse(requestBody!)).toMatchObject({ watermark: false });
    requestBody = undefined;
    await provider.generate({ model: "gpt-image-1", prompt: "cup" });
    expect(JSON.parse(requestBody!)).not.toHaveProperty("watermark");
  });

  it("moderation 生成与编辑都按调用方提供原样下发,缺省不发", async () => {
    const bodies: Array<string | FormData> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      bodies.push(init?.body as string | FormData);
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 });
    }));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await provider.generate({ model: "gpt-image-2.6-flare", prompt: "cup", moderation: "low" });
    await provider.generate({ model: "doubao-seedream-4-0-250828", prompt: "cup" });
    expect(JSON.parse(bodies[0] as string)).toMatchObject({ moderation: "low" });
    expect(JSON.parse(bodies[1] as string)).not.toHaveProperty("moderation");
    const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
    await provider.editImage({ model: "gpt-image-2.6-flare", prompt: "cup", moderation: "low", sourceImage: { data: png, filename: "src.png", mimeType: "image/png" } });
    await provider.editImage({ model: "gpt-image-2.6-flare", prompt: "cup", sourceImage: { data: png, filename: "src.png", mimeType: "image/png" } });
    expect((bodies[2] as FormData).get("moderation")).toBe("low");
    expect((bodies[3] as FormData).get("moderation")).toBeNull();
  });

  it.each([false, true])("工作台 522 后按原幂等键恢复，带参考图=%s", async (withReference) => {
    vi.useFakeTimers();
    try {
      const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
      const fetchMock = vi.fn().mockResolvedValueOnce(new Response("error code: 522", { status: 522 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ data: [{ b64_json: png.toString("base64") }] }));
      vi.stubGlobal("fetch", fetchMock);
      const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "test" }, { studio: true });
      const images = withReference ? [{ data: png, filename: "ref.png", mimeType: "image/png" }] : undefined;
      const pending = provider.generate({ model: "gpt-image-2.6-sunburst", prompt: "stand", images, idempotencyKey: "job-A" });
      const result = expect(pending).resolves.toMatchObject({ image: png });
      await vi.runAllTimersAsync();
      await result;
      expect(fetchMock.mock.calls).toHaveLength(3);
      for (const [url, init] of fetchMock.mock.calls) {
        expect(url.pathname).toBe(withReference ? "/v1/images/edits" : "/v1/images/generations");
        expect(new Headers(init.headers).get("Idempotency-Key")).toBe("job-A");
        expect(init.body).toBe(fetchMock.mock.calls[0]![1].body);
      }
    } finally { vi.useRealTimers(); }
  });

  it("幂等键仍在处理中时继续轮询原请求直到完成", async () => {
    vi.useFakeTimers();
    try {
      const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ error: { code: "idempotent_in_progress" } }, { status: 409 }))
        .mockResolvedValueOnce(Response.json({ data: [{ b64_json: png.toString("base64") }] }));
      vi.stubGlobal("fetch", fetchMock);
      const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "test" });
      const pending = provider.generate({ model: "seedream-5-5", prompt: "stand", idempotencyKey: "job-C" });
      const result = expect(pending).resolves.toMatchObject({ image: png });
      await vi.runAllTimersAsync();
      await result;
      expect(fetchMock).toHaveBeenCalledTimes(13);
      expect(fetchMock.mock.calls.map(([, init]) => new Headers(init.headers).get("Idempotency-Key"))).toEqual(Array(13).fill("job-C"));
    } finally { vi.useRealTimers(); }
  });

  it("收到网关请求 ID 时只查询原图，不再次提交生成", async () => {
    const id = crypto.randomUUID();
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ gateway_request_id: id }, { status: 522 }))
      .mockResolvedValueOnce(Response.json({ gateway_request_id: id, data: [{ b64_json: "iVBORw0KGgo=" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "test" }, { studio: true });
    const output = await provider.generate({ model: "gpt-image-2", prompt: "stand", idempotencyKey: "job-B" });
    expect(output.image).toEqual(Buffer.from("89504e470d0a1a0a", "hex"));
    expect(fetchMock.mock.calls.map(([url, init]) => [url.pathname, init.method])).toEqual([
      ["/v1/images/generations", "POST"], ["/v1/images/generations/" + id, "GET"],
    ]);
  });

  it.each([false, true])("浏览器版 GPT 生图优先使用短链接并兼容内嵌图片，带参考图=%s", async (withReference) => {
    const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
    const fetchMock = vi.fn(async (_url: URL, _init?: RequestInit) =>
      Response.json({ data: [{ b64_json: png.toString("base64") }] }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "test" }, { studio: true });
    const images = withReference ? [{ data: png, filename: "ref.png", mimeType: "image/png" }] : undefined;
    const result = await provider.generate({ model: "gpt-image-2.6-sunburst", prompt: "stand", images });
    expect(result.image).toEqual(png);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url.pathname).toBe(withReference ? "/v1/images/edits" : "/v1/images/generations");
    const body = init?.body;
    expect(body instanceof FormData ? body.get("response_format") : JSON.parse(String(body)).response_format).toBe("url");
  });

  it("浏览器版已返回成图链接但下载失败时，不重发生图请求", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ url: "https://cdn.example.test/image.png" }] }))
      .mockResolvedValueOnce(new Response(null, { status: 410 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "test" }, { studio: true });
    await expect(provider.generate({ model: "gpt-image-2.6-sunburst", prompt: "stand" })).rejects.toThrow(/中转站.*下载.*重复计费/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]![1].headers).toBeUndefined();
  });

  it("默认配置下 GPT image 省略 response_format，其余兼容模型请求 b64_json", async () => {
    let requestBody: string | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: URL, init?: RequestInit) => {
      requestBody = init?.body as string;
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("generated").toString("base64") }] }), { status: 200 });
    }));
    const provider = new OpenAiCompatibleImageProvider({ baseUrl: "https://example.test/v1", apiKey: "secret" });
    await provider.generate({ model: "gpt-image-2", prompt: "cup" });
    expect(JSON.parse(requestBody!)).not.toHaveProperty("response_format");
    requestBody = undefined;
    await provider.generate({ model: "doubao-seedream-4-0-250828", prompt: "cup" });
    expect(JSON.parse(requestBody!)).toMatchObject({ response_format: "b64_json" });
  });

  it("sniffImageMimeType 覆盖 png/jpeg/webp 签名，未知字节返回 null", () => {
    expect(sniffImageMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]))).toBe("image/png");
    expect(sniffImageMimeType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe("image/jpeg");
    expect(sniffImageMimeType(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4, 0), Buffer.from("WEBP"), Buffer.alloc(4)]))).toBe("image/webp");
    expect(sniffImageMimeType(Buffer.from("not an image"))).toBeNull();
    expect(sniffImageMimeType(Buffer.alloc(0))).toBeNull();
  });
});
