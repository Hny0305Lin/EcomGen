import { randomUUID } from "node:crypto";
import { MAX_PRODUCT_IMAGE_ASSETS, MAX_PROJECT_IMAGE_ASSETS, projectImageCapacity, type AssetRole } from "@ecomgen/contracts";
import type { SqliteDatabase } from "../database.js";
import { type Row, now } from "./internal.js";

export interface AssetRecord {
  id: string;
  projectId: string;
  role: AssetRole;
  storagePath: string;
  hash: string;
  originalName: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  purpose?: "SKU";
  createdAt: string;
}

/** 上传和素材改类都需要在写事务内重新核对额度。 */
export class AssetCapacityError extends Error {}

/** 改类不会新增图片，只检查转入产品图时的数量。 */
export function checkAssetCapacity(assets: AssetRecord[], role: AssetRole, adding = true): void {
  const capacity = projectImageCapacity(assets);
  if (adding && !capacity.REFERENCE) throw new AssetCapacityError(`项目商品图和参考图合计最多上传 ${MAX_PROJECT_IMAGE_ASSETS} 张`);
  if (role === "PRODUCT_TRUTH" && capacity.products >= MAX_PRODUCT_IMAGE_ASSETS) {
    throw new AssetCapacityError(`项目最多上传 ${MAX_PRODUCT_IMAGE_ASSETS} 张商品图`);
  }
}

export class AssetRepository {
  public constructor(private readonly db: SqliteDatabase) { }

  public listAssets(projectId: string): AssetRecord[] { return (this.db.prepare("SELECT * FROM assets WHERE project_id=? ORDER BY created_at").all(projectId) as Row[]).map(mapAsset); }
  public getAsset(id: string): AssetRecord | undefined { const row = this.db.prepare("SELECT * FROM assets WHERE id=?").get(id); return row ? mapAsset(row as Row) : undefined; }
  public createAsset(input: Omit<AssetRecord, "id" | "createdAt">): AssetRecord {
    return this.db.transaction(() => {
      if (input.purpose !== "SKU" && input.mimeType.startsWith("image/")) {
        checkAssetCapacity(this.listAssets(input.projectId), input.role);
      }
      const record: AssetRecord = { ...input, id: randomUUID(), createdAt: now() };
      this.db.prepare(`INSERT INTO assets (id,project_id,role,storage_path,hash,original_name,mime_type,width,height,purpose,created_at)
        VALUES (@id,@projectId,@role,@storagePath,@hash,@originalName,@mimeType,@width,@height,@purpose,@createdAt)`).run({ ...record, purpose: record.purpose ?? null });
      return record;
    }).immediate();
  }

  public updateAssetRole(id: string, role: AssetRole): AssetRecord | undefined {
    return this.db.transaction(() => {
      const current = this.getAsset(id);
      if (!current) return undefined;
      if (role !== current.role && current.purpose !== "SKU" && current.mimeType.startsWith("image/")) {
        checkAssetCapacity(this.listAssets(current.projectId), role, false);
      }
      this.db.prepare("UPDATE assets SET role=? WHERE id=?").run(role, id);
      return { ...current, role };
    }).immediate();
  }

  /** 先查后删：返回被删记录供 API 删除存储文件；不存在返回 undefined。 */
  public deleteAsset(id: string): AssetRecord | undefined {
    const row = this.db.prepare("SELECT * FROM assets WHERE id=?").get(id);
    if (!row) return undefined;
    this.db.prepare("DELETE FROM assets WHERE id=?").run(id);
    return mapAsset(row as Row);
  }
}

function mapAsset(row: Row): AssetRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    role: row.role as AssetRole,
    storagePath: String(row.storage_path),
    hash: String(row.hash),
    originalName: String(row.original_name),
    mimeType: String(row.mime_type),
    width: row.width === null || row.width === undefined ? null : Number(row.width),
    height: row.height === null || row.height === undefined ? null : Number(row.height),
    purpose: row.purpose === "SKU" ? "SKU" : undefined,
    createdAt: String(row.created_at)
  };
}
