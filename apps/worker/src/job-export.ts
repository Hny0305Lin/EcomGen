import archiver from "archiver";
import { stat } from "node:fs/promises";
import type { JobRecord, OutputRecord, ProjectRecord } from "@ecomgen/core";
import type { LongImageExportConfig } from "@ecomgen/contracts";
import type { WorkerContext } from "./context.js";
import { safeName } from "./context.js";
import { LONG_IMAGE_DIVIDER_COLOR, LONG_IMAGE_DIVIDER_HEIGHT, LONG_IMAGE_ENCODING_QUALITY, orderLongImageScreens, renderLongImage, type LongImageRender } from "./long-image.js";

export async function executeExport(ctx: WorkerContext, job: JobRecord): Promise<void> {
  const { repository, storage, events, updateJob, throwIfCancelled, projectFor } = ctx;
  throwIfCancelled(job);
  const project = projectFor(job); const outputIds = Array.isArray(job.input.outputIds) ? job.input.outputIds.filter((value): value is string => typeof value === "string") : undefined;
  const available = repository.listOutputs(project.id);
  const ranks = new Map(repository.listStoryboardItems(project.id).map((item, index) => [item.id, index]));
  const byId = new Map(available.map((output) => [output.id, output]));
  const outputs = outputIds ? outputIds.map((id) => {
    const output = byId.get(id);
    if (!output) throw new Error("导出结果缺失或不属于当前项目，无法完整打包");
    return output;
  })
    : available.slice().sort((a, b) => (ranks.get(a.storyboardItemId) ?? 0) - (ranks.get(b.storyboardItemId) ?? 0) || a.candidateIndex - b.candidateIndex); if (outputs.length === 0) throw new Error("No outputs are available for export");
  const exportRecord = repository.getExportByJobId(job.id); await updateJob(job, { progress: 25 });
  // 长图在 ZIP 打包前合成：失败直接让任务 FAILED，不产出半成品导出记录。
  const longImageConfig = readLongImageConfig(job.input.longImage);
  const longImage = longImageConfig
    ? await renderLongImage({
      // 拼接顺序：请求 outputIds 的数组顺序（用户在导出弹窗可调整）优先；
      // 全量导出回退分镜 sort_order（此时才需要查询分镜列表），listOutputs 的 created_at DESC 只是逐张打包的展示序。
      screens: orderLongImageScreens(
        outputs,
        outputIds ? undefined : new Map(repository.listStoryboardItems(project.id).map((item, index) => [item.id, index] as const)),
        outputIds,
      ).map((output) => ({ outputId: output.id, absolutePath: storage.absolute(output.storagePath) })),
      config: longImageConfig,
      nameStem: safeName(project.name),
    })
    : null;
  if (longImage) await updateJob(job, { progress: 50 });
  // manifest 让导出包可追溯到事实、模板、Prompt、审核结果和输出内容 hash；
  // 长图段只引用 outputId 与几何，来源信息由 storyboard 段按 outputId 关联，不重复。
  const items = outputs.map((output) => repository.getStoryboardItem(output.storyboardItemId));
  const names = outputs.map((output, index) => exportFileName(project, output, index, items[index]?.assetType));
  const manifest = {
    version: 1, generatedAt: new Date().toISOString(),
    project: { id: project.id, name: project.name, platforms: project.platformTargets, category: project.category,
      imageResolution: project.imageResolution, imageAspectRatio: project.imageAspectRatio },
    facts: { verified: project.verifiedFacts, prohibited: project.prohibitedClaims, brandGuidelines: project.brandGuidelines },
    storyboard: outputs.map((output, index) => {
      const item = items[index];
      return {
        fileName: names[index], outputId: output.id, jobId: output.jobId, assetType: item?.assetType ?? null,
        displayName: item?.displayName ?? null, templateVariant: item?.templateVariant ?? null, mode: item?.mode ?? null,
        candidateIndex: output.candidateIndex, generationSnapshot: output.generationSnapshot,
        prompt: output.generationSnapshot?.compiledPrompt ?? item?.compiledPrompt ?? null, sha256: output.hash,
      };
    }),
    ...(longImage ? { longImage: longImageManifest(longImage) } : {}),
  };
  // 流式导出：图片从磁盘直接进 archiver 管道，内存峰值从"全部图片 + 整个 ZIP"降为常数级；
  // zlib level 1——产物是已压缩的 PNG/JPEG，level 9 几乎无压缩收益，纯耗 CPU。长图产物同样先落盘再入 ZIP。
  try {
    const stored = await storage.putExportStream(project.id, async (destination) => {
      const zip = archiver("zip", { zlib: { level: 1 } });
      const settled = new Promise<void>((resolve, reject) => {
        destination.once("close", () => resolve());
        destination.once("error", reject);
        zip.once("error", reject);
      });
      zip.pipe(destination);
      for (const [index, output] of outputs.entries()) {
        const absolutePath = storage.absolute(output.storagePath);
        zip.file(absolutePath, { name: names[index]!, stats: await stat(absolutePath) });
      }
      if (longImage) for (const file of longImage.files) zip.file(file.path, { name: `long-image/${file.name}` });
      zip.append(Buffer.from(JSON.stringify(manifest, null, 2), "utf8"), { name: "manifest.json" });
      await zip.finalize();
      await settled;
    });
    const target = exportRecord ?? repository.createExport({ projectId: project.id, jobId: job.id, status: "QUEUED", storagePath: null }); const updated = repository.updateExport(target.id, { status: "SUCCEEDED", storagePath: stored.path }); await events.publish(project.id, "export.updated", { export: updated });
  } finally {
    await longImage?.cleanup();
  }
}

function longImageManifest(render: LongImageRender) {
  const { config, layout, slices, files } = render;
  return {
    targetWidth: config.targetWidth,
    dividerColor: LONG_IMAGE_DIVIDER_COLOR,
    dividerHeight: LONG_IMAGE_DIVIDER_HEIGHT,
    format: "jpeg",
    quality: LONG_IMAGE_ENCODING_QUALITY,
    resampleKernel: "lanczos3",
    totalHeight: layout.totalHeight,
    screens: layout.screens,
    // files[0] 是整图，切片文件按顺序跟在后面；名字从产物侧派生，避免双份维护
    slices: slices.map((slice, index) => ({ name: files[index + 1]!.name, ...slice })),
  };
}

/** job.input 由 API 校验后写入，这里只做窄化兜底（对齐 print-pack 读取版式快照的口径）。 */
function readLongImageConfig(value: unknown): LongImageExportConfig | null {
  if (!value || typeof value !== "object" || typeof (value as LongImageExportConfig).targetWidth !== "number") return null;
  return value as LongImageExportConfig;
}

function exportFileName(project: ProjectRecord, output: OutputRecord, index: number, assetType?: string): string {
  const extension = output.storagePath.slice(output.storagePath.lastIndexOf("."));
  const imageExtension = extension.startsWith(".") ? extension : output.generationSnapshot?.series ? ".png" : "";
  const code = output.generationSnapshot?.skuCode;
  const sku = code ? "_" + safeName(code).slice(0, 40) : "";
  return safeName(project.name).slice(0, code ? 28 : 80) + "_" + String(index + 1).padStart(2, "0") + sku + "_" + safeName(assetType ?? "image") + imageExtension;
}
