import type { ProjectRecord } from "./projectRepository.js";
import { randomUUID } from "node:crypto";
import type { SkuBatch, SkuBatchHistoryItem, SkuBatchSku, SkuBatchStatus } from "@ecomgen/contracts";
import type { SqliteDatabase } from "../database.js";
import { type Row, json, now, parse } from "./internal.js";

/** 仅供执行端解析的文件位置与已授权的分割配置，公开记录只包含来源和内容摘要。 */
export interface SkuDerivation {
  source: NonNullable<SkuBatchSku["source"]>;
  maskPath?: string;
  protectPath?: string;
  segmentation?: NonNullable<ProjectRecord["segmentationModel"]>;
}
export type SkuBatchRecord = SkuBatch;
export type SkuBatchSkuRecord = SkuBatchSku;
type NewBatch = Omit<SkuBatch, "createdAt" | "updatedAt" | "skus"> & {
  skus: Array<Omit<SkuBatchSku, "id" | "jobId" | "progress" | "retryable">>;
};

function aggregate(skus: SkuBatchSku[], preview: string | null, confirmed: boolean): SkuBatchStatus {
  const has = (status: SkuBatchSku["status"]) => skus.some((sku) => sku.status === status);
  if (has("BLOCKED")) return "DRAFT";
  if (has("RUNNING")) return "RUNNING";
  if (has("QUEUED")) return "QUEUED";
  if (has("CANCELLED") || has("FAILED")) return has("SUCCEEDED") ? "PARTIAL" : "FAILED";
  if (!has("READY")) return "SUCCEEDED";
  if (preview && !confirmed && skus.find((row)=>row.id===preview)?.status==="SUCCEEDED") return "AWAITING_CONFIRMATION";
  return has("SUCCEEDED") ? "PARTIAL" : "PRECHECKED";
}

/** 只保存预检和授权映射。运行、取消、恢复及失败统一从 jobs 读取，旧任务不能覆盖新尝试。 */
export class SkuBatchRepository {
  public constructor(private readonly db: SqliteDatabase) {}

  public create(input: NewBatch): SkuBatchRecord {
    const at = now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO sku_batches (id,project_id,category,composition,status,scene_description,
          scene_reference_asset_ids_json,preview_sku_id,preview_confirmed,image_resolution,image_aspect_ratio,
          estimated_cost_json,preflight_json,created_at,updated_at)
        VALUES (@id,@projectId,@category,@composition,@status,@sceneDescription,@sceneReferenceAssetIds,
          @previewSkuId,@previewConfirmed,@imageResolution,@imageAspectRatio,@estimatedCost,@preflight,@at,@at)`,
        )
        .run({
          ...input,
          at,
          sceneReferenceAssetIds: json(input.sceneReferenceAssetIds),
          previewConfirmed: Number(input.previewConfirmed),
          estimatedCost: json(input.estimatedCost),
          preflight: json(input.preflight),
        });
      const insert = this.db.prepare(`INSERT INTO sku_batch_skus (id,batch_id,sku_code,name,variant,asset_ids_json,
          storyboard_item_id,status,error,created_at,updated_at)
        VALUES (@id,@batchId,@skuCode,@name,@variant,@assetIds,@storyboardItemId,@status,@error,@at,@at)`);
      for (const sku of input.skus)
        insert.run({ ...sku, id: randomUUID(), batchId: input.id, assetIds: json(sku.assetIds), at });
    })();
    return this.get(input.id)!;
  }

  public get(id: string): SkuBatchRecord | undefined {
    const row = this.db.prepare("SELECT * FROM sku_batches WHERE id=?").get(id) as Row | undefined;
    return row ? this.map(row) : undefined;
  }

  public list(projectId: string): SkuBatchRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM sku_batches WHERE project_id=? ORDER BY created_at DESC, rowid DESC")
      .all(projectId) as Row[];
    return rows.map((row) => this.map(row));
  }

  /** 全局历史列表带项目名称，供独立 SKU 工作区浏览。 */
  public listAll(): SkuBatchHistoryItem[] {
    const rows = this.db
      .prepare("SELECT b.*,p.name AS project_name FROM sku_batches b JOIN projects p ON p.id=b.project_id ORDER BY b.created_at DESC, b.rowid DESC")
      .all() as Row[];
    return rows.map((row) => ({ ...this.map(row), projectName: String(row.project_name) }));
  }

  /** 删除批次本身及其 SKU 行。运行中的任务必须先停止，避免 worker 继续写入已删除的批次。 */
  public delete(id: string): "deleted" | "missing" | "running" {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT id FROM sku_batches WHERE id=?").get(id) as Row | undefined;
      if (!row) return "missing" as const;
      const active = this.db.prepare("SELECT 1 FROM jobs WHERE json_extract(input_json,'$.skuBatchId')=? AND status IN ('QUEUED','RUNNING') LIMIT 1").get(id);
      if (active) return "running" as const;
      this.db.prepare("DELETE FROM sku_batches WHERE id=?").run(id);
      return "deleted" as const;
    })();
  }

  public update(id: string, patch: Partial<Pick<SkuBatch, "previewSkuId" | "previewConfirmed">>): void {
    this.db
      .prepare(
        `UPDATE sku_batches SET preview_sku_id=COALESCE(?,preview_sku_id),
      preview_confirmed=COALESCE(?,preview_confirmed),updated_at=? WHERE id=?`,
      )
      .run(patch.previewSkuId ?? null, patch.previewConfirmed == null ? null : Number(patch.previewConfirmed), now(), id);
  }

  public bind(id: string, itemId: string, jobId: string): void {
    const result = this.db
      .prepare(
        `UPDATE sku_batch_skus SET storyboard_item_id=?,job_id=?,updated_at=?
      WHERE id=? AND (storyboard_item_id IS NULL OR storyboard_item_id=?)`,
      )
      .run(itemId, jobId, now(), id, itemId);
    if (result.changes !== 1) throw new Error("SKU 执行条目不匹配");
  }

  private map(row: Row): SkuBatchRecord {
    const rows = this.db
      .prepare(
        `SELECT s.*,j.status AS job_status,j.progress,j.retryable,j.error_json,j.updated_at AS job_at,
        json_extract(j.input_json,'$.skuDerivation.source') AS source,
        json_extract(j.input_json,'$.imageAspectRatio') AS requested_ratio
      FROM sku_batch_skus s LEFT JOIN jobs j ON s.job_id=j.id WHERE s.batch_id=? ORDER BY s.rowid`,
      )
      .all(row.id) as Row[];
    const skus = rows.map(
      (s): SkuBatchSku => ({
        id: String(s.id),
        skuCode: String(s.sku_code),
        name: String(s.name),
        variant: s.variant == null ? null : String(s.variant),
        assetIds: parse(s.asset_ids_json),
        storyboardItemId: s.storyboard_item_id ? String(s.storyboard_item_id) : null,
        jobId: s.job_id ? String(s.job_id) : null,
        ...(s.source ? {source:parse<NonNullable<SkuBatchSku["source"]>>(s.source)} : {}),
        ...(s.requested_ratio ? {requestedAspectRatio:s.requested_ratio as SkuBatch["imageAspectRatio"]} : {}),
        progress: Number(s.progress ?? 0),
        retryable: Boolean(s.retryable),
        status: (s.job_status ?? s.status) as SkuBatchSku["status"],
        error: s.error_json
          ? String(parse<{ message?: string }>(s.error_json).message ?? "任务失败")
          : s.error == null
            ? null
            : String(s.error),
      }),
    );
    const previewSkuId = row.preview_sku_id ? String(row.preview_sku_id) : null;
    const previewConfirmed = Boolean(row.preview_confirmed);
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      category: row.category as SkuBatch["category"],
      composition: row.composition as SkuBatch["composition"],
      sceneDescription: String(row.scene_description),
      sceneReferenceAssetIds: parse(row.scene_reference_asset_ids_json),
      previewSkuId,
      previewConfirmed,
      status: row.status === "DRAFT" ? "DRAFT" : aggregate(skus, previewSkuId, previewConfirmed),
      imageResolution: row.image_resolution as SkuBatch["imageResolution"],
      imageAspectRatio: row.image_aspect_ratio as SkuBatch["imageAspectRatio"],
      estimatedCost: parse(row.estimated_cost_json),
      preflight: parse(row.preflight_json),
      createdAt: String(row.created_at),
      updatedAt: [String(row.updated_at), ...rows.map((s) => String(s.job_at ?? s.updated_at))].sort().at(-1)!,
      skus,
    };
  }
}
