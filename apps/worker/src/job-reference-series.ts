import { randomUUID } from "node:crypto";
import { MAX_GENERATION_REFERENCE_IMAGES, SERIES_SHOTS, isSeriesTruth, type ReferenceSeriesInput, type SeriesShot, type SeriesShotDefinition } from "@ecomgen/contracts";
import { EXTERNAL_REQUEST_STARTED, requestFingerprint, type AssetRecord, type JobRecord, type ProjectRecord } from "@ecomgen/core";
import { enqueue } from "@ecomgen/jobs";
import { planReferenceSeries } from "@ecomgen/agent";
import { buildReasoningModel } from "@ecomgen/providers";
import { seriesPrompt } from "./series-image.js";
import type { WorkerContext } from "./context.js";

type Source = ReferenceSeriesInput["sources"][number];
type Snapshot = ReferenceSeriesInput & { project: ProjectRecord; assets: AssetRecord[]; inputLimit: number };

/** 优先保留商品和获准使用的模特图。超限的必需素材会阻止该张出图。 */
export function seriesShotInputs(snapshot: ReferenceSeriesInput, shot: SeriesShotDefinition, inputLimit: number) {
  const { sources, evidence, genericModel } = snapshot;
  const sourceFor = (role: Source["role"]) => sources.find((source) => source.role === role);
  const sourceById = (assetId: string | undefined) => sources.find((source) => source.assetId === assetId);
  const front = sourceFor("FRONT");
  const product = front ?? sourceFor("PRODUCT") ?? sourceFor("BACK") ?? (!genericModel && shot.model ? sourceFor("TRY_ON") : undefined);
  const detail = sourceFor("DETAIL");
  const warnings: string[] = [];
  if (shot.source) {
    const detailIndex = shot.source === "DETAIL_1" ? 0 : shot.source === "DETAIL_2" ? 1 : undefined;
    const source = shot.source === "FRONT" ? front : shot.source === "BACK" ? sourceFor("BACK") : shot.source === "MACRO" ? detail : sourceById(evidence[detailIndex ?? 0]?.assetId);
    const blocked = !source ? {
      FRONT: "待补同款正面照片，或将已有正面照片标记为同款正面。",
      BACK: "待补同款背面照片，或将已有背面照片标记为同款背面。",
      MACRO: "待补可看清材质的同款细节照片。",
      DETAIL_1: "待在同款照片上标注第一个可辨认的细节。",
      DETAIL_2: "待标注另一个可辨认的细节。",
      STRUCTURE: "待标注可用于购买判断的可见结构。",
    }[shot.source] : undefined;
    const annotations = detailIndex !== undefined ? evidence.slice(detailIndex, detailIndex + 1)
      : shot.source === "STRUCTURE" ? evidence.filter((entry) => entry.assetId === source?.assetId) : [];
    if (shot.source === "STRUCTURE" && source && evidence.length > annotations.length) warnings.push("此图展示同一张来源照片上的结构。另一来源上的部位可查看对应的细节图。");
    return { inputs: source ? [source] : [], annotations, sourceId: source?.assetId, blocked, warnings };
  }
  const model = shot.model && !genericModel ? sourceFor("TRY_ON") ?? sourceFor("MODEL") : undefined;
  const required = [...new Map([product, model].filter((entry): entry is Source => Boolean(entry)).map((entry) => [entry.assetId, entry])).values()];
  const optional = [
    ...(shot.model ? sources.filter((entry) => entry.role === "POSE") : []),
    ...sources.filter((entry) => entry.role === "STYLE" || entry.role === "LAYOUT"),
  ];
  const inputs: Source[] = [];
  let refs = 0;
  for (const entry of [...required, ...optional]) {
    const isReference = !isSeriesTruth(entry.role);
    if (inputs.length >= inputLimit || (isReference && refs >= MAX_GENERATION_REFERENCE_IMAGES)) {
      if (!required.includes(entry)) warnings.push(`超出本镜参考图容量，已略过${entry.role === "POSE" ? "姿态" : entry.role === "STYLE" ? "风格" : "版式"}参考。`);
      continue;
    }
    inputs.push(entry);
    if (isReference) refs++;
  }
  const blocked = !product ? "待补一张可用于此镜的同款商品照片。" : inputLimit === 0 ? "当前模型不支持参考图，无法用商品真值出图。"
    : required.some((entry) => !inputs.includes(entry)) ? "当前模型只接收一张图，已排除必需的同款试穿或模特参考。请改用多图模型，或选择通用成人模特。" : undefined;
  return { inputs: blocked ? [] : inputs, annotations: [], sourceId: undefined, blocked, warnings: [...new Set(warnings)] };
}

export function seriesGenerationInput(item: { promptInstruction: string; series?: SeriesShot | null }) {
  return { series: item.series, finalPrompt: item.promptInstruction };
}

export async function executeReferenceSeries(ctx: WorkerContext, job: JobRecord): Promise<void> {
  const { repository, events, executionQueue, throwIfCancelled, updateJob, visionImageContents } = ctx;
  const snapshot = job.input.referenceSeries as Snapshot;
  const { project } = snapshot;
  throwIfCancelled(job);
  let items = repository.listStoryboardItems(project.id).filter((item) => item.series?.planJobId === job.id);
  if (!items.length) {
    const provider = ctx.providerFor(job.providerId);
    const model = provider.models.find((entry) => entry.id === job.modelId);
    if (!model) throw new Error("系列规划使用的推理模型已被移除");
    const allowed = SERIES_SHOTS.filter((shot) => snapshot.shotIds.includes(shot.id));
    const sources = snapshot.sources.filter((source) => !snapshot.genericModel || (source.role !== "MODEL" && source.role !== "TRY_ON"));
    const assets = sources.map((source) => snapshot.assets.find((asset) => asset.id === source.assetId)!);
    const images = model.supportsVision ? await visionImageContents(assets) : undefined;
    throwIfCancelled(job);
    await updateJob(job, { progress: 30, providerTaskId: EXTERNAL_REQUEST_STARTED });
    const direction = await planReferenceSeries({
      model: buildReasoningModel({ providerId: provider.id, modelId: model.id, baseUrl: provider.baseUrl, protocol: provider.reasoningProtocol, supportsVision: model.supportsVision, supportsThinking: model.supportsThinking, supportsStructuredOutput: model.supportsStructuredOutput }),
      apiKey: ctx.secrets.decrypt(provider.encryptedApiKey),
      market: { platformTargets: project.platformTargets, targetMarket: project.targetMarket, copyLanguage: project.copyLanguage, promptLanguage: project.promptLanguage, productCategory: project.category },
      promptLanguage: project.promptLanguage,
      instruction: String(job.input.userInstruction),
      description: project.productDescription,
      verifiedFacts: project.verifiedFacts,
      prohibitedClaims: project.prohibitedClaims,
      brandGuidelines: project.brandGuidelines,
      choices: allowed,
      sources: sources.map((source, index) => ({ role: source.role, name: assets[index]!.originalName })),
      images,
    });
    throwIfCancelled(job);
    const drafted = allowed.flatMap((definition) => {
      const planned = direction.shots.find((entry) => entry.id === definition.id);
      if (!planned) return [];
      const { warnings, ...routing } = seriesShotInputs(snapshot, definition, snapshot.inputLimit);
      const series: SeriesShot = { ...routing, planJobId: job.id, shotId: definition.id, intent: definition.intent, execution: definition.source ? "SOURCE" : "GENERATE", background: direction.background, contentChannel: definition.content === true };
      const riskFlags = [...warnings];
      if (direction.conflict && !definition.source) riskFlags.push("规划检测到参考款式冲突。此镜以同款商品图为准，其他素材只用于指定参考用途。");
      if (!definition.source && !model.supportsVision) riskFlags.push("规划模型无法检查参考款式冲突，请对照商品图复核。");
      if (definition.model && !definition.source && !series.inputs.some((entry) => entry.role === "TRY_ON" || entry.role === "MODEL")) riskFlags.push("采用通用成人模特，跨镜模特一致性需复核。");
      const promptInstruction = definition.source
        ? `保留同款来源照片的商品像素。${definition.intent}。引线与短标签来自用户标注。` : planned.prompt;
      return [{
        assetType: definition.template, displayName: definition.label, shotRole: definition.role, templateVariant: null, candidateCount: 1,
        imageProviderId: project.imageProviderId, imageModelId: project.imageModelId, imageResolution: project.imageResolution,
        imageAspectRatio: planned.ratio ?? (project.imageAspectRatio === "AUTO" ? definition.ratio : project.imageAspectRatio),
        referencedAssets: series.inputs.map((entry) => entry.assetId), mode: definition.source ? "PIXEL_PROTECTED" as const : "CREATIVE" as const,
        status: snapshot.autoGenerate ? "CONFIRMED" as const : "DRAFT" as const,
        promptInstruction,
        compiledPrompt: !definition.source && !series.blocked ? seriesPrompt(promptInstruction, series, project.promptLanguage === "ENGLISH") : null, factClaims: series.annotations.map((entry) => entry.label).filter((label) => project.verifiedFacts.includes(label)), riskFlags, series,
        sortOrder: SERIES_SHOTS.indexOf(definition),
      }];
    });
    items = repository.writeTransaction(() => {
      throwIfCancelled(job);
      const status = snapshot.autoGenerate ? "CONFIRMED" : "DRAFT";
      const storyboard = repository.saveStoryboard(project.id, direction.style, status, drafted);
      const saved = repository.listStoryboardItems(project.id).filter((item) => item.storyboardVersion === storyboard.version);
      if (snapshot.autoGenerate) {
        for (const item of saved) {
          if (item.series?.blocked) continue;
          const input = { ...seriesGenerationInput(item), generationBatchId: job.id, candidateIndex: 1, imageAspectRatio: item.imageAspectRatio, imageResolution: item.imageResolution };
          repository.createJob({ id: randomUUID(), projectId: project.id, storyboardItemId: item.id, type: "GENERATE", input,
            requestFingerprint: requestFingerprint({ type: "GENERATE", projectId: project.id, itemId: item.id, input }),
            providerId: item.imageProviderId, modelId: item.imageModelId,
            estimatedCost: item.series?.execution === "SOURCE" ? { status: "KNOWN", amount: 0, unit: "local" } : { status: "UNKNOWN", unit: "provider-defined" },
          });
        }
      }
      // 分镜、子任务和检查点一起提交。崩溃恢复继续推进该批次，避免重新执行规划请求。
      repository.updateJob(job.id, { providerTaskId: null, progress: 90 });
      return saved;
    });
  }
  const children = repository.listJobs(project.id).filter((child) => child.type === "GENERATE" && child.status === "QUEUED" && child.input.generationBatchId === job.id);
  try {
    await Promise.all(children.map((child) => enqueue(executionQueue, { jobId: child.id, kind: "generate" })));
    await events.publish(project.id, "storyboard.updated", { storyboard: repository.getStoryboard(project.id), items });
  } catch (error) {
    console.error("Series persisted; worker will reconcile queued jobs", error);
  }
}
