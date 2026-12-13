import { dressFormColorMatchProp, dressFormShotFromAssetType, fixedShotFromAssetType, GALLERY_VIEW_LABELS, SERIES_SHOTS, type GalleryAlbumList, type GalleryImagePage, type GalleryView } from "@ecomgen/contracts";
import type { SqliteDatabase } from "../database.js";
import type { AssetRepository } from "./assetRepository.js";
import { resolveModelByReferenceHashes } from "./modelRepository.js";
import type { GenerationSnapshot } from "./outputRepository.js";

type Image = GalleryImagePage["items"][number];
type Album = GalleryAlbumList["items"][number];
type Identity = Pick<NonNullable<Image["model"]>, "id" | "name">;
type Input = Image["inputs"][number];

interface GalleryRow {
  id: string;
  hash: string;
  jobId: string;
  storyboardItemId: string;
  generationBatchId: string | null;
  parentOutputId: string | null;
  rootOutputId: string | null;
  createdAt: string;
  width: number | null;
  height: number | null;
  title: string;
  assetType: string;
  shotRole: string | null;
  referencedAssets: string;
  snapshot: string | null;
  rootSnapshot: string | null;
  seriesPlan: string | null;
}

interface GalleryFilters {
  modelId?: string;
  view?: GalleryView;
  q?: string;
  cursor?: string;
  limit: number;
}

const APPAREL_CATEGORY = /服装|服饰|女装|男装|童装|内衣|泳装|汉服|裙装|上衣|裤装|睡衣|家居服|运动服|apparel|clothing|fashion/i;
const MANNEQUIN = /ghost-mannequin|人台|立体单品|无模特.*展示|\bmannequin\b/i;
const MODEL = /model-showcase|try-on-virtual|模特上身|真人试穿|模特试穿/;
const ANGLES = /multi-angle-grid|多角度|正面|背面|侧面|三视图|四视图|六视图/;
const DETAIL = /detail-macro|细节|微距|特写|结构标注/;

function readJson<T>(value: string | null): T | undefined {
  return value ? JSON.parse(value) as T : undefined;
}

function describeShot(shot: { title: string; assetType: string; shotRole: string | null }, series: GenerationSnapshot["series"]) {
  const dressFormShot = dressFormShotFromAssetType(shot.assetType);
  if (dressFormShot) {
    return { view: "MANNEQUIN" as const, tags: [GALLERY_VIEW_LABELS.MANNEQUIN, "实体人台", dressFormShot.label, "AI 成图"] };
  }
  const definition = series ? SERIES_SHOTS.find(({ id }) => id === series.shotId) : fixedShotFromAssetType(shot.assetType);
  const shotId = definition?.id;
  const description = `${shot.assetType} ${shot.title}`;
  let view: GalleryView = "OTHER";
  if (MANNEQUIN.test(description)) view = "MANNEQUIN";
  else if (shotId === "buyer-detail" || shotId === "text-creative" || DETAIL.test(description) || shot.assetType === "exploded-view") view = "DETAIL";
  else if (definition?.model || MODEL.test(description)) view = "MODEL";
  else if (shotId === "front" || shotId === "back" || ANGLES.test(description)) view = "ANGLES";
  else if (shot.shotRole === "DETAIL" && shot.assetType !== "flat-lay") view = "DETAIL";
  const tags = [GALLERY_VIEW_LABELS[view], definition?.label,
    shotId === "front" || (!definition && shot.title.includes("正面")) ? "正面" : null,
    shotId === "back" || (!definition && shot.title.includes("背面")) ? "背面" : null,
    !definition && shot.title.includes("侧面") ? "侧面" : null,
    series?.execution === "SOURCE" ? "原图衍生" : "AI 成图",
    ...(series?.annotations.map(({ label }) => label) ?? []),
  ];
  return { view, tags: tags.filter((tag): tag is string => Boolean(tag)) };
}

/** 图集按现有项目聚合，图片始终引用输出原件，图集读取与项目删除共用外键生命周期。 */
export class GalleryRepository {
  public constructor(private readonly db: SqliteDatabase, private readonly assets: Pick<AssetRepository, "listAssets">) {}

  public listAlbums(modelId?: string): GalleryAlbumList {
    const projects = this.db.prepare(`
      SELECT p.id, p.name, p.category, MAX(o.created_at) AS updatedAt
      FROM projects p JOIN outputs o ON o.project_id=p.id
      GROUP BY p.id ORDER BY updatedAt DESC, p.id DESC
    `).all() as Array<{ id: string; name: string; category: string | null }>;
    return { items: projects.flatMap((project) => {
      const gallery = this.readProject(project);
      if (!gallery || (modelId && !gallery.images.some((image) => image.model?.id === modelId))) return [];
      const images = this.forModel(gallery.images, modelId);
      const cover = (modelId ? images.find((image) => image.model?.id === modelId && image.view === "MODEL") : undefined)
        ?? images.find((image) => image.view === "MANNEQUIN")
        ?? images.find((image) => image.view === "MODEL")
        ?? images[0]!;
      return [{ projectId: project.id, name: project.name, category: project.category, cover: { id: cover.id, hash: cover.hash }, imageCount: images.length } satisfies Album];
    }) };
  }

  public listImages(projectId: string, filters: GalleryFilters): GalleryImagePage | undefined {
    const project = this.db.prepare("SELECT id, name, category FROM projects WHERE id=?").get(projectId) as { id: string; name: string; category: string | null } | undefined;
    const gallery = project && this.readProject(project);
    if (!gallery) return undefined;
    const q = filters.q?.toLowerCase();
    const matching = this.forModel(gallery.images, filters.modelId).filter((image) =>
      (!filters.view || image.view === filters.view) && (!q || [image.title, ...image.tags, ...image.inputs.map(({ name }) => name)].some((value) => value?.toLowerCase().includes(q))),
    );
    // 游标只记最后一张图的时间和 ID，新图出现在前页时不会使后页重叠或漏项。
    const [time, id] = filters.cursor?.split("|") ?? [];
    const remaining = time && id ? matching.filter((image) => image.createdAt < time || (image.createdAt === time && image.id < id)) : matching;
    const items = remaining.slice(0, filters.limit);
    const last = items.at(-1);
    return { items, productAssets: gallery.productAssets, total: matching.length, nextCursor: last && remaining.length > items.length ? `${last.createdAt}|${last.id}` : null };
  }

  private forModel(images: Image[], modelId: string | undefined): Image[] {
    if (!modelId) return images;
    if (!images.some((image) => image.model?.id === modelId)) return [];
    return images.filter((image) => image.model?.id === modelId || (!image.model && image.view !== "MODEL"));
  }

  private readProject(project: { id: string; category: string | null }): { images: Image[]; productAssets: GalleryImagePage["productAssets"] } | undefined {
    const rows = this.db.prepare(`
      SELECT o.id, o.hash, o.job_id AS jobId, o.storyboard_item_id AS storyboardItemId,
        o.generation_batch_id AS generationBatchId, o.parent_output_id AS parentOutputId, o.root_output_id AS rootOutputId,
        o.width, o.height, o.created_at AS createdAt, i.display_name AS title, i.asset_type AS assetType,
        i.shot_role AS shotRole, i.referenced_assets_json AS referencedAssets, o.generation_snapshot_json AS snapshot,
        root.generation_snapshot_json AS rootSnapshot, json_extract(plan.input_json, '$.referenceSeries') AS seriesPlan
      FROM outputs o
      JOIN storyboard_items i ON i.id=o.storyboard_item_id
      LEFT JOIN outputs root ON root.id=COALESCE(o.root_output_id, o.parent_output_id) AND root.project_id=o.project_id
      LEFT JOIN jobs plan ON plan.id=json_extract(COALESCE(root.generation_snapshot_json, o.generation_snapshot_json), '$.series.planJobId') AND plan.project_id=o.project_id
      WHERE o.project_id=? ORDER BY o.created_at DESC, o.id DESC
    `).all(project.id) as GalleryRow[];
    const records = rows.map((row) => {
      const output = readJson<GenerationSnapshot>(row.snapshot);
      const origin = readJson<GenerationSnapshot>(row.rootSnapshot) ?? output;
      const plan = readJson<{ family: "APPAREL" | "GENERAL"; modelId?: string; modelIdentity?: { name: string }; assets?: Array<{ id: string; originalName: string; hash: string }> }>(row.seriesPlan);
      const shot = origin?.galleryShot ?? row;
      return { row, origin, plan, shot, ...describeShot(shot, origin?.series) };
    });
    if (!records.length || (!APPAREL_CATEGORY.test(project.category ?? "") && !records.some(({ plan, shot, view, origin }) =>
      plan?.family === "APPAREL" || (!origin?.series && (view === "MANNEQUIN" || shot.assetType === "try-on-virtual" || ["half", "full"].includes(fixedShotFromAssetType(shot.assetType)?.id ?? ""))),
    ))) return undefined;

    const assets = new Map(this.assets.listAssets(project.id).map((asset) => [asset.id, asset]));
    const productAssets = [...assets.values()]
      .filter((asset) => asset.role === "PRODUCT_TRUTH" && asset.mimeType.startsWith("image/"))
      .map(({ id, originalName, hash }) => ({ id, name: originalName, hash }));
    const models = new Map((this.db.prepare("SELECT id, name FROM models").all() as Array<{ id: string; name: string }>).map(({ id, name }) => [id, name]));
    const matches = new Map<string, Identity | null>();
    const buildInput = (id: string, known?: { name?: string; role?: string; hash?: string }): Input => {
      const asset = assets.get(id);
      return { id, name: known?.name ?? asset?.originalName ?? null, role: known?.role ?? asset?.role ?? null,
        hash: known?.hash ?? asset?.hash ?? null, available: Boolean(asset && (!known?.hash || asset.hash === known.hash)) };
    };
    return { productAssets, images: records.map(({ row, origin, plan, shot, view, tags }) => {
      const executed = origin?.inputAssets ?? origin?.series?.inputs.map(({ assetId, role }) => {
        const asset = plan?.assets?.find(({ id }) => id === assetId);
        return { id: assetId, role, hash: origin.assetHashes?.[assetId] ?? asset?.hash, name: asset?.originalName };
      });
      const storyboard = readJson<string[]>(row.referencedAssets) ?? [];
      const inputs = executed ? executed.map((input) => buildInput(input.id, input)) : storyboard.map((id) => buildInput(id));
      let identity = origin?.galleryModel;
      if (identity === undefined && (view === "MODEL" || origin?.series?.inputs.some(({ role }) => role === "MODEL"))) {
        const role = origin?.series ? "MODEL" : "STYLE_REFERENCE";
        const hashes = inputs.flatMap((input) => input.role === role && input.hash ? [input.hash] : []);
        if (hashes.length && plan?.modelId) identity = { id: plan.modelId, name: plan.modelIdentity?.name ?? null };
        else {
          const key = JSON.stringify(hashes.sort());
          if (!matches.has(key)) matches.set(key, resolveModelByReferenceHashes(this.db, hashes));
          identity = matches.get(key);
        }
      }
      const model = identity ? { ...identity, name: models.get(identity.id) ?? identity.name, available: models.has(identity.id) } : null;
      const prop = dressFormColorMatchProp(origin?.dressFormColorMatchProp);
      const imageTags = [...tags, prop?.label, project.category, model?.name, row.parentOutputId ? "编辑版本" : null];
      return { id: row.id, hash: row.hash, projectId: project.id, storyboardItemId: row.storyboardItemId, jobId: row.jobId,
        generationBatchId: row.generationBatchId, parentOutputId: row.parentOutputId, rootOutputId: row.rootOutputId,
        title: shot.title, view, tags: [...new Set(imageTags.filter((tag): tag is string => Boolean(tag)))], model, inputs,
        inputSource: executed ? "EXECUTED" : storyboard.length ? "STORYBOARD" : "UNKNOWN",
        createdAt: row.createdAt, width: row.width, height: row.height };
    }) };
  }
}
