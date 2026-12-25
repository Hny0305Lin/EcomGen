import type { EditOperation, ImageQuality, ModelCapabilities } from "@ecomgen/contracts";
import { isGptImageModel } from "@ecomgen/contracts";

import { requestSignal } from "./abort.js";

export interface ProviderConnection {
  baseUrl: string;
  apiKey: string;
}

export interface ImageGenerationInput {
  model: string;
  prompt: string;
  /** 同一业务执行重试时保持不变，供兼容 Provider 去重。 */
  idempotencyKey?: string;
  /** 兼容渠道无法保证去重时，由调用方禁止自动重发已提交的调用。 */
  disableTransientRetry?: boolean;
  size?: string;
  /** Gemini 使用的输出宽高比；OpenAI Images 适配器不读取此字段。 */
  imageAspectRatio?: string;
  /** Gemini 使用的输出分辨率（1K/2K/4K）；OpenAI Images 适配器不读取此字段。 */
  imageResolution?: string;
  /** 质量档位（gpt-image 语义）；调用方负责只在认识该参数的模型上提供。 */
  quality?: ImageQuality;
  images?: Array<{ data: Buffer; filename: string; mimeType: string }>;
  mask?: { data: Buffer; filename: string; mimeType: string };
  inputFidelity?: "low" | "high";
  /**
   * 透明底输出。只有确实支持该参数的模型才能收到它（判定见
   * contracts 的 supportsTransparentBackground），且必须与 outputFormat 的 png/webp 同用——
   * jpeg 装不下 alpha，Provider 会直接报错或悄悄给一张不带透明的图。
   */
  background?: "transparent" | "opaque" | "auto";
  outputFormat?: "png" | "webp" | "jpeg";
  /**
   * 火山方舟图片接口的域名专属参数，缺省不下发。Seedream 默认给图片加“AI生成”水印，
   * 电商成图必须显式关闭；其他模型收到未知字段有被拒风险，所以只有调用方明确提供才携带。
   */
  watermark?: boolean;
  /**
   * gpt-image 系的审核档位(官方仅 auto|low 两档,low 为最宽松)。调用方按模型能力
   * 提供,适配器原样转发;缺省不下发,避免未知字段被兼容渠道拒收。
   */
  moderation?: "low" | "auto";
  operation?: EditOperation;
  /** 调用方取消信号；中断会真正断开在途请求，避免取消后继续等待并按次计费。 */
  signal?: AbortSignal;
}

export interface ImageInput {
  data: Buffer;
  filename: string;
  mimeType: string;
}

export interface ImageEditInput {
  model: string;
  prompt: string;
  /** 同一业务执行重试时保持不变，供兼容 Provider 去重。 */
  idempotencyKey?: string;
  quality?: ImageQuality;
  size?: string;
  imageAspectRatio?: string;
  imageResolution?: string;
  sourceImage: ImageInput;
  referenceImages?: ImageInput[];
  mask?: ImageInput;
  /**
   * 编辑操作提示；一个都不传表示这次不是注册表里的编辑操作（例如花型工坊的整图改风格），
   * 而不是"某个操作没写"。适配器只在提供时才把它作为表单字段发给上游：
   * 拿一个语义不符的操作名去顶替会误导支持该字段的 Provider，不如如实空着。
   */
  operation?: EditOperation;
  inputFidelity?: "low" | "high";
  /** 透明底输出；语义与 ImageGenerationInput.background 相同。 */
  background?: "transparent" | "opaque" | "auto";
  outputFormat?: "png" | "webp" | "jpeg";
  /** 调用方取消信号；中断会真正断开在途请求，避免取消后继续等待并按次计费。 */
  /** gpt-image 系的审核档位;语义与 ImageGenerationInput.moderation 相同。 */
  moderation?: "low" | "auto";
  signal?: AbortSignal;
}

export interface ImageEditCapabilities {
  supportsMaskEdit: boolean;
  supportsUnmaskedEdit: boolean;
  supportsMultiReference: boolean;
  supportsOutpaint: boolean;
  supportsInputFidelity: boolean;
  supportsNaturalBlend: boolean;
}

const OPENAI_COMPATIBLE_EDIT_CAPABILITIES: ImageEditCapabilities = {
  supportsMaskEdit: true,
  supportsUnmaskedEdit: true,
  supportsMultiReference: true,
  supportsOutpaint: true,
  supportsInputFidelity: true,
  supportsNaturalBlend: true
};

const GEMINI_EDIT_CAPABILITIES: ImageEditCapabilities = {
  supportsMaskEdit: false,
  supportsUnmaskedEdit: true,
  supportsMultiReference: true,
  supportsOutpaint: false,
  supportsInputFidelity: false,
  supportsNaturalBlend: true
};

export interface ImageGenerationResult {
  image: Buffer;
  mimeType: string;
  providerTaskId?: string;
}

export interface ProviderProbeResult { latencyMs: number; models: string[] | null; }

/**
 * input_fidelity 支持矩阵（OpenAI API Reference）：gpt-image-1 / 1.5 支持 low|high，
 * gpt-image-1-mini 仅 low；gpt-image-2 必须省略该参数（默认即高保真）。
 */
export function highInputFidelityForOpenAiImageModel(modelId: string): "high" | "low" | undefined {
  const id = modelId.trim();
  if (/^gpt-image-1-mini$/i.test(id)) return "low";
  if (/^(gpt-image-1|gpt-image-1\.5)$/i.test(id)) return "high";
  return undefined;
}

// gpt-image high 档带参考图的 edits 请求经常超过 2 分钟；超时过短会把本可完成的
// 生成直接杀掉。允许通过环境变量按部署调整，默认 5 分钟。
const DEFAULT_IMAGE_REQUEST_TIMEOUT_MS = 300_000;
/** 下载 Provider 返回的图片 URL；该请求与生图请求同源受控，同样需要超时与取消。 */
const IMAGE_DOWNLOAD_TIMEOUT_MS = 120_000;
/** 模型列表探测（GET /models）超时；挂起的上游不能让连通性测试或模型发现无限等待。 */
export const MODEL_LIST_TIMEOUT_MS = 15_000;
const IMAGE_REQUEST_RETRIES = 1;
const IDEMPOTENT_IN_PROGRESS_RETRIES = 60;
const RETRYABLE_IMAGE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

function imageRequestTimeoutMs(): number {
  const raw = Number(process.env.ECOMGEN_IMAGE_TIMEOUT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_IMAGE_REQUEST_TIMEOUT_MS;
  return Math.min(600_000, Math.max(60_000, raw));
}

/**
 * 生图请求瞬时错误（网络失败、超时、408/429/5xx）判定。
 * 不含 AbortError：取消只可能来自调用方信号，重发一次就是再付一次费。
 */
function isTransientImageRequestError(error: unknown): boolean {
  if (error instanceof ProviderError) {
    // 网关已用尽可用上游并结束请求，同键重发只会得到 409，自动换键又可能重复计费。
    return RETRYABLE_IMAGE_STATUS.has(error.status) && imageErrorCode(error.message) !== "upstream_exhausted";
  }
  const name = error instanceof Error ? error.name : "";
  // TimeoutError 来自 AbortSignal.timeout；TypeError 通常是底层网络失败。
  return name === "TimeoutError" || name === "TypeError";
}

function imageErrorCode(body: string): string | undefined {
  try {
    const code = (JSON.parse(body) as { error?: { code?: unknown } })?.error?.code;
    return typeof code === "string" ? code : undefined;
  } catch {
    // 兼容渠道也可能直接返回文本或 HTML 错误页。
    return undefined;
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * 按字节签名识别 PNG/JPEG/WEBP。b64 响应不带格式声明，兼容 Provider（如 Seedream）实际
 * 返回 JPEG；URL 分支的 content-type 也可能缺失或失真，字节签名优先。
 */
export function sniffImageMimeType(buffer: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return "image/png";
  if (buffer.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)) return "image/jpeg";
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("latin1") === "RIFF" && buffer.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** 兼容网关有时把 data URI 放入 url 或 b64_json。只在内存中解码，避免把它当作外部下载地址。 */
export function decodeImageDataUri(value: string): { data: Buffer; mimeType: string } {
  const prefix = /^data:image[/](?:png|jpe?g|webp);base64,/i.exec(value);
  if (!prefix) throw new ProviderError("中转站返回的内嵌图片格式不受支持", 502);
  const data = Buffer.from(value.slice(prefix[0].length), "base64");
  const mimeType = sniffImageMimeType(data);
  if (!mimeType) throw new ProviderError("中转站返回的内嵌图片无法识别", 502);
  return { data, mimeType };
}

export class OpenAiCompatibleImageProvider {
  public constructor(private readonly connection: ProviderConnection, private readonly options: { preferInlineImages?: boolean; studio?: boolean } = {}) { }

  // 默认保留原生 GPT Image 协议，只有明确选择工作台网关协议时才请求短链接。
  private responseFormat(model: string): string | undefined {
    if (this.options.preferInlineImages || !isGptImageModel(model)) return "b64_json";
    return this.options.studio ? "url" : undefined;
  }

  public async generate(input: ImageGenerationInput): Promise<ImageGenerationResult> {
    if (input.images?.length) return this.edit(input);
    const response = await this.postWithRetry(new URL("images/generations", this.baseUrl()), this.headers({
      "content-type": "application/json",
      ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {})
    }), JSON.stringify({
      model: input.model,
      prompt: input.prompt,
      size: input.size,
      quality: input.quality,
      response_format: this.responseFormat(input.model),
      // 只在调用方明确要求时下发：默认请求保持原样，不带 background/output_format/watermark。
      ...(input.background ? { background: input.background } : {}),
      ...(input.outputFormat ? { output_format: input.outputFormat } : {}),
      ...(input.watermark !== undefined ? { watermark: input.watermark } : {}),
      ...(input.moderation ? { moderation: input.moderation } : {}),
      n: 1
    }), input.signal, input.disableTransientRetry);
    return this.readImageResponse(response, input.signal, input.disableTransientRetry);
  }

  public async editImage(input: ImageEditInput): Promise<ImageGenerationResult> {
    return this.edit({
      model: input.model,
      prompt: input.prompt,
      quality: input.quality,
      size: input.size,
      images: [input.sourceImage, ...(input.referenceImages ?? [])],
      mask: input.mask,
      inputFidelity: input.inputFidelity,
      background: input.background,
      outputFormat: input.outputFormat,
      moderation: input.moderation,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      signal: input.signal
    });
  }

  public async probe(): Promise<ProviderProbeResult> {
    // 只读取 /models，不调用生图接口，避免“测试连接”产生模型费用或副作用。
    const started = Date.now();
    const response = await fetch(new URL("models", this.baseUrl()), { headers: this.headers(), signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS) });
    if (!response.ok) throw new ProviderError(`Provider models endpoint returned HTTP ${response.status}`, response.status);
    const body = await response.json() as { data?: Array<{ id?: string }> };
    return { latencyMs: Date.now() - started, models: Array.isArray(body.data) ? body.data.flatMap((entry) => typeof entry.id === "string" ? [entry.id] : []) : null };
  }

  private async edit(input: ImageGenerationInput): Promise<ImageGenerationResult> {
    const form = new FormData();
    form.set("model", input.model);
    form.set("prompt", input.prompt);
    const format = this.responseFormat(input.model);
    if (format) form.set("response_format", format);
    if (input.operation) form.set("operation", input.operation);
    if (input.size) form.set("size", input.size);
    if (input.quality) form.set("quality", input.quality);
    if (input.inputFidelity) form.set("input_fidelity", input.inputFidelity);
    if (input.background) form.set("background", input.background);
    if (input.outputFormat) form.set("output_format", input.outputFormat);
    if (input.moderation) form.set("moderation", input.moderation);
    for (const image of input.images ?? []) {
      form.append("image", new Blob([new Uint8Array(image.data)], { type: image.mimeType }), image.filename);
    }
    if (input.mask) form.append("mask", new Blob([new Uint8Array(input.mask.data)], { type: input.mask.mimeType }), input.mask.filename);
    const response = await this.postWithRetry(new URL("images/edits", this.baseUrl()), this.headers(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}), form, input.signal, input.disableTransientRetry);
    return this.readImageResponse(response, input.signal, input.disableTransientRetry);
  }

  /** 兼容渠道的常规请求可按原策略对瞬时故障重试，需由上游实现幂等键去重。 */
  private async postWithRetry(url: URL, headers: Record<string, string>, body: BodyInit, cancel?: AbortSignal, disableTransientRetry = false): Promise<Response> {
    let previousError: unknown;
    let inProgressRetries = 0;
    const retries = disableTransientRetry ? 0 : IMAGE_REQUEST_RETRIES;
    for (let attempt = 0; ; attempt += 1) {
      cancel?.throwIfAborted();
      try {
        const response = await fetch(url, {
          method: "POST",
          headers,
          body,
          signal: requestSignal(cancel, imageRequestTimeoutMs())
        });
        if (response.ok) return response;
        const message = await response.text();
        throw new ProviderError(message, response.status);
      } catch (error) {
        // 取消不是瞬时故障：重试会再发一次已计费的生成请求。
        if (cancel?.aborted) throw error;
        // 同键回放的终态冲突只说明上次请求已结束，保留第一次响应中的状态码和失败原因。
        if (previousError instanceof ProviderError && headers["Idempotency-Key"] && error instanceof ProviderError
          && error.status === 409 && imageErrorCode(error.message) === "idempotent_terminal_state") throw previousError;
        // 已知请求编号时只查询原结果。SKU 的禁重发标志优先于网关的同键恢复策略。
        if (this.options.studio && error instanceof ProviderError && error.status === 522) {
          let id: unknown;
          try { id = JSON.parse(error.message)?.gateway_request_id; } catch { /* 纯文本超时没有请求编号 */ }
          if (typeof id === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) {
            const lookup = await fetch(new URL("images/generations/" + id, this.baseUrl()), {
              method: "GET", headers: this.headers(), signal: requestSignal(cancel, imageRequestTimeoutMs()),
            });
            if (!lookup.ok) throw error;
            return lookup;
          }
          if (id != null) throw error;
        }
        const replay = !disableTransientRetry && headers["Idempotency-Key"] && error instanceof ProviderError
          && ((this.options.studio && attempt === 0 && error.status === 522)
            || (error.status === 409 && imageErrorCode(error.message) === "idempotent_in_progress" && inProgressRetries < IDEMPOTENT_IN_PROGRESS_RETRIES));
        if (replay) {
          if (error instanceof ProviderError && error.status === 409 && imageErrorCode(error.message) === "idempotent_in_progress") {
            inProgressRetries += 1;
            await new Promise<void>((resolve) => setTimeout(resolve, 1000 * Math.min(inProgressRetries, 5)));
          } else {
            await new Promise<void>((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
          }
        } else if (attempt >= retries || !isTransientImageRequestError(error)) throw error;
        previousError = error;
      }
    }
  }

  private async readImageResponse(response: Response, cancel?: AbortSignal, disableTransientRetry = false): Promise<ImageGenerationResult> {
    const body = await response.json() as { data?: Array<{ b64_json?: string; url?: string }>; task_id?: string; id?: string };
    const result = body.data?.[0];
    const value = result?.b64_json || result?.url;
    if (value && /^data:/i.test(value)) {
      const { data: image, mimeType } = decodeImageDataUri(value);
      return { image, mimeType, providerTaskId: body.task_id ?? body.id };
    }
    if (result?.b64_json) {
      const image = Buffer.from(result.b64_json, "base64");
      // b64 响应不声明格式：按字节签名识别。Seedream 等兼容 Provider 返回的是 JPEG，
      // 一律按 PNG 标注会让落盘扩展名与回传 Content-Type 全部失真。
      return { image, mimeType: sniffImageMimeType(image) ?? "image/png", providerTaskId: body.task_id ?? body.id };
    }
    if (result?.url) {
      // 下载发生在付费 POST 的重试范围之外。成图地址来自本次响应，不复用模型请求的鉴权头。
      try {
        const imageResponse = await fetch(result.url, { signal: requestSignal(cancel, IMAGE_DOWNLOAD_TIMEOUT_MS) });
        if (!imageResponse.ok) throw new ProviderError("Provider returned an unreadable image URL", imageResponse.status);
        const image = Buffer.from(await imageResponse.arrayBuffer());
        const detected = sniffImageMimeType(image);
        if ((this.options.preferInlineImages || this.options.studio) && !detected) throw new ProviderError("无法识别下载的图片", 502);
        const mimeType = detected ?? imageResponse.headers.get("content-type")?.split(";")[0] ?? "image/png";
        return { image, mimeType, providerTaskId: body.task_id ?? body.id };
      } catch (error) {
        cancel?.throwIfAborted();
        if (!this.options.preferInlineImages && !this.options.studio && !disableTransientRetry) throw error;
        throw new ImageDownloadError(error instanceof ProviderError ? error.status : 502);
      }
    }
    throw new ProviderError("Provider response does not contain an image", 502);
  }

  private baseUrl(): string {
    return this.connection.baseUrl.endsWith("/") ? this.connection.baseUrl : `${this.connection.baseUrl}/`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { authorization: `Bearer ${this.connection.apiKey}`, ...extra };
  }
}

export class ProviderError extends Error {
  public constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "ProviderError";
  }
}

/** 收到成图地址后取图失败，再次生成可能产生第二笔费用。 */
export class ImageDownloadError extends ProviderError {
  public constructor(status: number) {
    super("中转站已返回成图链接，但工作台下载失败。请尽快到中转站生图记录保存原图，避免重复计费。", status);
    this.name = "ImageDownloadError";
  }
}

export function supportsImageGeneration(capabilities: ModelCapabilities): boolean {
  return capabilities.imageApiKind !== null;
}

/** 能力由已选 API 适配器决定，避免让卖家为 Provider 协议做技术判断。 */
export function imageEditCapabilitiesFor(capabilities: ModelCapabilities): ImageEditCapabilities | null {
  if (capabilities.imageApiKind === "openai_images") return OPENAI_COMPATIBLE_EDIT_CAPABILITIES;
  if (capabilities.imageApiKind === "gemini") return GEMINI_EDIT_CAPABILITIES;
  return null;
}
