import { SkuLocalEdit, availableSegment, ratioNotice, canSubmitSku, type EditSource } from "./SkuLocalEdit";
import { SkuColorEditor } from "./SkuColorEditor";
import { App, Button, Image, Input, Select, Tag } from "antd";
import { ArrowDownToLine, Clock3, Plus, Trash2, WandSparkles } from "lucide-react";
import { skuRatioUnits, resolveSkuCodes, skuSubjectInstruction } from "@ecomgen/contracts";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  exportDownloadUrl,
  type Asset,
  type Output,
  type ProjectDetail,
  type SkuBatch,
} from "../../api/adapters/projectDetail";
import { useUploadAsset } from "../../api/hooks/useAssets";
import { useCopywritingResult, useCreateCopywritingJob } from "../../api/hooks/useCopywriting";
import { useJob } from "../../api/hooks/useJobs";
import { useCreateExportJob, useExport } from "../../api/hooks/useExport";
import { api, unwrap } from "../../api/client";
import type { components } from "../../api/schema";
import { qk } from "../../api/queryKeys";
import { assetPreviewUrl, outputPreviewUrl, outputThumbnailUrl } from "../../lib/assetUrl";
import { downloadOriginal, outputFileName } from "../../lib/downloadImage";
import { errorText } from "../../lib/errorText";
import { jobErrorText } from "../../lib/jobError";
import { randomUuid } from "../../lib/randomUuid";
import styles from "./workbench.module.css";

type Row = { skuCode: string; name: string; variant: string; assetIds: string[] };
type Classification = { rowIndex: number; category: SkuBatch["category"]; productType: string; confidence: number; summary: string };
type Sku = SkuBatch["skus"][number];
type Create = components["schemas"]["CreateSkuBatchInput"];
type Confirm = components["schemas"]["ConfirmSkuBatchInput"];
const empty = (): Row => ({ skuCode: "", name: "", variant: "", assetIds: [] });
const status: Record<Sku["status"] | SkuBatch["status"], string> = {
  READY: "待生成",
  BLOCKED: "预检阻断",
  QUEUED: "排队中",
  RUNNING: "生成中",
  SUCCEEDED: "已完成",
  FAILED: "失败",
  CANCELLED: "已取消",
  DRAFT: "未通过预检",
  PRECHECKED: "待授权",
  PARTIAL: "部分成功",
  AWAITING_CONFIRMATION: "待确认样图",
};
const roles: Record<string, string> = {
  PRODUCT_TRUTH: "商品真值",
  STYLE_REFERENCE: "风格参考",
  LAYOUT_REFERENCE: "版式参考",
};
const category: Record<SkuBatch["category"], string> = {
  GENERAL: "通用普货",
  PHONE: "手机及配件",
  APPAREL: "服装",
  COMPUTER: "电脑和办公",
  PET: "宠物用品",
};
const composition = { PRESERVE_COMPOSITION: "保持商品主体不变，只换场景", RECOMPOSE_SCENE: "按共同场景重新构图" };
const charge = "供应商未提供单价，费用未知。每张单独请求，按供应商实际用量计费。";
function options(values: Record<string, string>) {
  return Object.entries(values).map(([value, label]) => ({ value, label }));
}

/** 选图顺序与请求中的附件顺序一致。 */
function Inputs({
  ids,
  assets,
  current,
}: {
  ids: string[];
  assets: SkuBatch["preflight"]["assets"];
  current: Asset[];
}) {
  return (
    <div className={styles.skuThumbs}>
      {ids.map((id, index) => {
        const saved = assets.find((a) => a.id === id);
        const asset = current.find((a) => a.id === id && a.role === saved?.role && a.hash === saved.hash);
        return (
          <span key={id}>
            {asset && (
              <Image
                width={44}
                height={44}
                style={{ objectFit: "contain" }}
                src={assetPreviewUrl(asset)}
                alt={saved?.name}
              />
            )}
            <span>
              {index + 1} · {roles[saved?.role ?? ""]} {!asset && "已失效"}
              <small>{saved?.name ?? id}</small>
            </span>
          </span>
        );
      })}
    </div>
  );
}

function Editor({
  local,
  detail,
  initial,
  onCreated,
}: {
  detail: ProjectDetail;
  local: boolean;
  initial?: SkuBatch;
  onCreated: (batch: SkuBatch) => void;
}) {
  const { notification } = App.useApp();
  const upload = useUploadAsset();
  const createCopywriting = useCreateCopywritingJob(detail.id);
  const [uploading, setUploading] = useState(false);
  const [kind, setKind] = useState<SkuBatch["category"]>(() => {
    if (initial) return initial.category;
    const projectCategory = detail.category ?? "";
    if (/服|衣/.test(projectCategory)) return "APPAREL";
    if (/手机|配件|数码|电子|通讯/.test(projectCategory)) return "PHONE";
    return "GENERAL";
  });
  const [mode, setMode] = useState<keyof typeof composition>(initial?.composition === "RECOMPOSE_SCENE" ? initial.composition : "PRESERVE_COMPOSITION");
  const [scene, setScene] = useState(initial?.sceneDescription ?? "");
  const [skuAiJobId, setSkuAiJobId] = useState<string>();
  const handledSkuAiJobs = useRef(new Set<string>());
  const [skuClassifyJobId, setSkuClassifyJobId] = useState<string>();
  const [classification, setClassification] = useState<Classification[]>();
  const handledSkuClassifyJobs = useRef(new Set<string>());
  const classificationInputs = useRef(new Map<string, string>());
  const [refs, setRefs] = useState(initial?.sceneReferenceAssetIds ?? []);
  const [rows, setRows] = useState<Row[]>(
    () =>
      initial?.skus.map(({ skuCode, name, variant, assetIds }) => ({
        skuCode,
        name,
        variant: variant ?? "",
        assetIds,
      })) ?? [empty()],
  );
  const [preview, setPreview] = useState(
    initial?.previewSkuId ? initial.skus.findIndex((s) => s.id === initial.previewSkuId) : initial ? -1 : 0,
  );
  const assets = detail.assets.filter((a) => a.mimeType.startsWith("image/") && roles[a.role]);
  const skuAiJob = useJob(detail.id, skuAiJobId).data;
  const skuAiResult = useCopywritingResult(skuAiJobId, skuAiJob?.status === "SUCCEEDED");
  const skuClassifyJob = useJob(detail.id, skuClassifyJobId).data;
  const skuClassifyResult = useCopywritingResult(skuClassifyJobId, skuClassifyJob?.status === "SUCCEEDED");
  const skuAiActive = createCopywriting.isPending || skuAiJob?.status === "QUEUED" || skuAiJob?.status === "RUNNING";
  const skuClassifyActive = createCopywriting.isPending || skuClassifyJob?.status === "QUEUED" || skuClassifyJob?.status === "RUNNING";
  const skuAiUnavailableReason = assets.some((asset) => asset.role === "PRODUCT_TRUTH")
    ? undefined
    : "请先上传至少一张商品图";
  useEffect(() => {
    if (!skuAiJobId || !skuAiResult.data || handledSkuAiJobs.current.has(skuAiJobId)) return;
    handledSkuAiJobs.current.add(skuAiJobId);
    try {
      const draft = JSON.parse(skuAiResult.data.content) as {
        rows?: Array<{ name?: unknown; variant?: unknown }>;
        sceneDescription?: unknown;
      };
      if (!Array.isArray(draft.rows) || draft.rows.length !== rows.length)
        throw new Error("AI 返回的 SKU 行数与当前表单不一致");
      setRows((current) =>
        current.map((row, index) => {
          const next = draft.rows?.[index];
          const name = typeof next?.name === "string" ? next.name.trim() : "";
          const variant = typeof next?.variant === "string" ? next.variant.trim() : "";
          return { ...row, name: row.name.trim() || name, variant: row.variant.trim() || variant };
        }),
      );
      if (!scene.trim() && typeof draft.sceneDescription === "string" && draft.sceneDescription.trim())
        setScene(draft.sceneDescription.trim());
    } catch (error) {
      notification.error({
        title: "AI 填写结果无法使用",
        description: error instanceof Error ? error.message : "请重试",
      });
    } finally {
      setSkuAiJobId(undefined);
    }
  }, [notification, rows.length, scene, skuAiJobId, skuAiResult.data]);
  useEffect(() => {
    if (!skuAiJobId || !skuAiJob || skuAiJob.status !== "FAILED" || handledSkuAiJobs.current.has(skuAiJobId)) return;
    handledSkuAiJobs.current.add(skuAiJobId);
    notification.error({ title: "AI 批量填写失败", description: jobErrorText(skuAiJob) ?? "生成服务未返回内容" });
    setSkuAiJobId(undefined);
  }, [notification, skuAiJob, skuAiJobId]);
  useEffect(() => {
    if (!skuClassifyJobId || !skuClassifyResult.data || handledSkuClassifyJobs.current.has(skuClassifyJobId)) return;
    handledSkuClassifyJobs.current.add(skuClassifyJobId);
    try {
      const expected = classificationInputs.current.get(skuClassifyJobId);
      const current = JSON.stringify(rows.map((row) => row.assetIds));
      if (!expected || expected !== current) throw new Error("识别期间商品图或 SKU 行有变化，请重新识别");
      const draft = JSON.parse(skuClassifyResult.data.content) as { rows?: Array<Record<string, unknown>> };
      const categories = new Set(["GENERAL", "PHONE", "APPAREL", "COMPUTER", "PET"]);
      if (!Array.isArray(draft.rows) || draft.rows.length !== rows.length) throw new Error("AI 返回的识别行数与当前 SKU 行数不一致");
      const next = draft.rows.map((item, index) => {
        if (item.rowIndex !== index || typeof item.category !== "string" || !categories.has(item.category) || typeof item.productType !== "string" || typeof item.summary !== "string" || typeof item.confidence !== "number") throw new Error("AI 返回的商品识别结果无效");
        return { rowIndex: index, category: item.category as SkuBatch["category"], productType: item.productType, confidence: item.confidence, summary: item.summary };
      });
      setClassification(next);
      const distinct = new Set(next.map((item) => item.category));
      if (distinct.size !== 1) {
        notification.warning({ title: "识别到多个商品类目", description: "请确认批次类目后，再使用 AI 一键填写。" });
        setKind("GENERAL");
      } else {
        const detected = next[0]!.category;
        setKind(detected);
        const summary = next.map((item) => "第" + (item.rowIndex + 1) + "行：" + category[item.category] + " · " + item.productType + "（" + Math.round(item.confidence * 100) + "%）" + item.summary).join("\n");
        void writeSkuBatch(detected, summary);
      }
    } catch (error) {
      notification.error({ title: "AI 商品识别结果无法使用", description: error instanceof Error ? error.message : "请重试" });
    } finally {
      classificationInputs.current.delete(skuClassifyJobId);
      setSkuClassifyJobId(undefined);
    }
  }, [notification, rows, skuClassifyJobId, skuClassifyResult.data]);
  useEffect(() => {
    if (!skuClassifyJobId || !skuClassifyJob || skuClassifyJob.status !== "FAILED" || handledSkuClassifyJobs.current.has(skuClassifyJobId)) return;
    handledSkuClassifyJobs.current.add(skuClassifyJobId);
    notification.error({ title: "AI 商品识别失败", description: jobErrorText(skuClassifyJob) ?? "生成服务未返回内容" });
    classificationInputs.current.delete(skuClassifyJobId);
    setSkuClassifyJobId(undefined);
  }, [notification, skuClassifyJob, skuClassifyJobId]);
  const saved = assets.map((a) => ({ id: a.id, role: a.role, name: a.originalName ?? a.id, hash: a.hash ?? "" }));
  const patch = (i: number, change: Partial<Row>) =>
    setRows((list) => list.map((row, index) => (i === index ? { ...row, ...change } : row)));
  const create = useMutation({
    mutationFn: (body: Create) =>
      unwrap(api.POST("/projects/{projectId}/sku-batches", { params: { path: { projectId: detail.id } }, body })),
    onSuccess: ({ batch }) => onCreated(batch),
  });
  const codes = resolveSkuCodes(rows);
  const firstName = rows[0]?.name.trim() ?? "";
  const preserve = mode === "PRESERVE_COMPOSITION";
  const fillNames = () =>
    setRows((list) => list.map((row, i) => (i > 0 && !row.name.trim() ? { ...row, name: firstName } : row)));
  const all = rows.flatMap((row) => row.assetIds);
  const incomplete = rows.some((row) => !row.name.trim() || !row.assetIds.length);
  const reason = incomplete
    ? "请为每行填写商品名称，并至少选择一张商品图。"
    : new Set(codes).size !== rows.length
      ? "批次内的编号不能重复。"
      : [...all, ...refs].some((id) => !assets.some((a) => a.id === id))
        ? "请移除失效素材并补图。"
        : !local && !scene.trim() && !refs.length
          ? "请填写共同场景或选择参考图。"
          : "";
  function submit() {
    create.mutate({
      category: kind,
      composition: mode,
      sceneDescription: local ? "" : scene,
      sceneReferenceAssetIds: local ? [] : refs,
      ...(local ? { localOnly: true } : {}),
      ...(!local && preview >= 0 && rows.length > 1 ? { previewSkuCode: codes[preview] } : {}),
      skus: rows,
    });
  }
  async function writeSkuBatch(categoryOverride = kind, classificationSummary?: string) {
    if (skuAiActive || (skuClassifyActive && !classificationSummary) || skuAiUnavailableReason) return;
    try {
      const rowsContext = rows
        .map(
          (row, index) =>
            `${index + 1}. ${row.name.trim() || "未填写商品名"}${row.variant.trim() ? "（" + row.variant.trim() + "）" : ""}`,
        )
        .join("\n");
      const job = await createCopywriting.mutateAsync({
        target: "SKU_BATCH",
        regenerationKey: randomUuid(),
        userInstruction: [
          `当前 SKU 类目：${category[categoryOverride]}`,
          `构图方式：${composition[mode]}`,
          "批次商品：\n" + rowsContext,
          classificationSummary ?? (classification?.length
            ? "AI 商品识别结果（按行）：\n" + classification.map((item) => "第" + (item.rowIndex + 1) + "行：" + category[item.category] + " · " + item.productType + "（" + Math.round(item.confidence * 100) + "%）" + item.summary).join("\n")
            : ""),
          "仅补充空白字段，已有商品名称、变体和共同场景由用户确认后优先保留。",
          preserve
            ? "保持每款商品主体的原有颜色、结构、姿态和位置，只完善环境场景。"
            : "允许按共同场景重新安排商品位置、比例和视角，但必须保持各款商品可见特征。",
        ].join("\n"),
        skuCategory: category[categoryOverride],
        skuComposition: composition[mode],
        skuRows: rows.map((row) => ({ name: row.name, variant: row.variant })),
        ...(rows.every((row) => row.assetIds.length > 0)
          ? { skuImages: rows.map((row, rowIndex) => ({ rowIndex, assetIds: row.assetIds })) }
          : {}),
      });
      setSkuAiJobId(job.id);
    } catch (error) {
      notification.error({ title: "AI 批量填写提交失败", description: errorText(error) });
    }
  }
  async function classifySkuImages() {
    if (skuClassifyActive || skuAiActive || skuAiUnavailableReason) return;
    const missingRow = rows.findIndex((row) => row.assetIds.length === 0);
    if (missingRow >= 0) {
      notification.warning({ title: "每行都需要商品图", description: "请先为第 " + (missingRow + 1) + " 行选择至少一张商品真值图。" });
      return;
    }
    const skuImages = rows.map((row, rowIndex) => ({ rowIndex, assetIds: row.assetIds }));
    const fingerprint = JSON.stringify(skuImages.map((row) => row.assetIds));
    try {
      setClassification(undefined);
      const job = await createCopywriting.mutateAsync({
        target: "SKU_CLASSIFY",
        regenerationKey: randomUuid(),
        skuCategory: category.GENERAL,
        skuRows: rows.map((row) => ({ name: row.name, variant: row.variant })),
        skuImages,
      });
      classificationInputs.current.set(job.id, fingerprint);
      setSkuClassifyJobId(job.id);
    } catch (error) {
      notification.error({ title: "AI 商品识别提交失败", description: errorText(error) });
    }
  }
  function picker(ids: string[], index?: number) {
    const product = index !== undefined;
    const change = (next: string[]) => (product ? patch(index, { assetIds: next }) : setRefs(next));
    const add = async (files: File[], layout: boolean) => {
      setUploading(true);
      let next = ids;
      try {
        for (const file of files) {
          const asset = await upload.mutateAsync({
            projectId: detail.id,
            file,
            kind: product ? "PRODUCT" : "REFERENCE",
            layout,
            purpose: "SKU",
          });
          const role = product ? "PRODUCT_TRUTH" : layout ? "LAYOUT_REFERENCE" : "STYLE_REFERENCE";
          if (asset.role !== role)
            throw new Error("项目已有相同图片，角色为" + roles[asset.role] + "，请使用对应角色或更换图片");
          next = [...new Set([...next, asset.id])];
          change(next);
        }
      } catch (error) {
        notification.error({ title: "上传失败", description: errorText(error) });
      } finally {
        setUploading(false);
      }
    };
    const uploader = (label: string, layout = false) => (
      <label className={styles.skuUpload}>
        {label}
        <input
          type="file"
          accept="image/*"
          multiple
          aria-label={label}
          disabled={uploading}
          onChange={(event) => {
            void add(Array.from(event.target.files ?? []), layout);
            event.target.value = "";
          }}
        />
      </label>
    );
    return (
      <>
        <div className={styles.skuActions}>
          <Select
            mode="multiple"
            disabled={uploading}
            style={{ flex: "1 1 220px", minWidth: 0 }}
            value={ids}
            onChange={change}
            placeholder={product ? "按顺序选择商品真值图" : "选择共同参考图"}
            aria-label={product ? "第" + (index + 1) + "行商品图" : "共同参考图"}
            options={saved
              .filter((a) => (a.role === "PRODUCT_TRUTH") === product)
              .map((a) => ({ value: a.id, label: roles[a.role] + " · " + a.name }))}
          />
          {uploader(product ? "上传商品图" : "上传风格图")}
          {!product && uploader("上传版式图", true)}
        </div>
        <Inputs assets={saved} ids={ids} current={assets} />
      </>
    );
  }
  return (
    <section className={styles.skuStack}>
      <div className={styles.skuCard}>
        <div className={styles.skuActions}>
          <strong>1　核对商品与图片</strong>
          <Select aria-label="类目预设" value={kind} options={options(category)} onChange={setKind} />
          {kind === "GENERAL" ? (
            <Button
              icon={<WandSparkles size={14} />}
              loading={skuClassifyActive || skuAiActive}
              disabled={Boolean(skuAiUnavailableReason) || skuClassifyActive || skuAiActive || uploading}
              title={skuAiUnavailableReason ?? "先按每行已选商品图识别产品类目，再补齐 SKU 信息和共同场景"}
              onClick={() => void classifySkuImages()}
            >
              AI 识别并填写
            </Button>
          ) : (
            <Button
              icon={<WandSparkles size={14} />}
              loading={skuAiActive}
              disabled={Boolean(skuAiUnavailableReason) || skuAiActive || skuClassifyActive}
              title={skuAiUnavailableReason ?? "根据商品图和当前表单补齐空白的 SKU 信息与共同场景"}
              onClick={() => void writeSkuBatch()}
            >
              AI 一键填写
            </Button>
          )}
        </div>
        {classification && (
          <div className={styles.skuInstruction} aria-live="polite">
            {classification.map((item) => (
              <p key={item.rowIndex}>
                第 {item.rowIndex + 1} 行 · {category[item.category]} · {item.productType} · 置信度 {Math.round(item.confidence * 100)}%<br />
                {item.summary}
              </p>
            ))}
          </div>
        )}
        <p>编号留空将自动分配。每行第一张为主图，其余用于核对细节。SKU 专用上传不占项目素材库的数量额度，每行最多选择 6 张商品图。</p>
        {rows.map((row, i) => (
          <div className={styles.skuEntry} key={i}>
            <div className={styles.skuFields}>
              <b>{String(i + 1).padStart(2, "0")}</b>
              <Input
                aria-label={"第" + (i + 1) + "行 SKU 编号（选填）"}
                placeholder={"编号选填 · " + codes[i]}
                maxLength={100}
                value={row.skuCode}
                onChange={(e) => patch(i, { skuCode: e.target.value })}
              />
              <div className={styles.skuName}>
                <Input
                  placeholder="商品名称"
                  aria-label={"第" + (i + 1) + "行商品名称"}
                  maxLength={160}
                  value={row.name}
                  onChange={(e) => patch(i, { name: e.target.value })}
                />
                {i === 0 && rows.length > 1 && (
                  <Button
                    type="link"
                    size="small"
                    icon={<ArrowDownToLine size={14} />}
                    title="将首行商品名称填入下方空白行，保留已填写的名称"
                    disabled={!firstName || !rows.slice(1).some((r) => !r.name.trim())}
                    onClick={fillNames}
                  >
                    一键填充
                  </Button>
                )}
              </div>
              <Input
                placeholder="颜色、款式等变体"
                maxLength={300}
                value={row.variant}
                onChange={(e) => patch(i, { variant: e.target.value })}
              />
              <Button
                type="text"
                icon={<Trash2 size={15} />}
                aria-label="移除行"
                disabled={rows.length === 1 || uploading}
                onClick={() => {
                  setRows(rows.filter((_, n) => i !== n));
                  setPreview(preview === i ? 0 : preview > i ? preview - 1 : preview);
                }}
              />
            </div>
            {picker(row.assetIds, i)}
          </div>
        ))}
        <div>
          <Button
            disabled={rows.length >= 100 || uploading}
            icon={<Plus size={15} />}
            onClick={() => setRows([...rows, empty()])}
          >
            添加 SKU
          </Button>
        </div>
        {new Set(all).size !== all.length && (
          <p className={styles.skuError}>多行共用同一商品图，请确认外观一致，避免串色。</p>
        )}
        <p>
          {kind === "PHONE"
            ? "请补齐镜头、接口、标识或挂绳连接件特写。仅容量等不可见属性不同，建议确认是否需要重复出图。"
            : kind === "APPAREL"
              ? "请补齐领口、肩带、蕾丝、印花和接缝特写。如需改为平铺、人台或成年模特展示，请选重新构图并补齐对应视角。"
              : kind === "COMPUTER"
                ? "请补齐接口、按键布局、屏幕比例、线缆和随附部件特写。不要根据外观推断处理器、内存或性能。"
                : kind === "PET"
                  ? "请补齐尺寸参照、扣件、缝线、连接件和随附部件特写。功能及安全性以已确认信息为准。"
              : "请核对商品材质、外形、标识、连接件等可见细节，并补充主体关键部位的特写，避免遗漏。"}
        </p>
      </div>
      {!local && (
        <div className={styles.skuCard}>
          <div className={styles.skuActions}>
            <strong>2　设定共同场景</strong>
            <Select style={{ minWidth: 238 }} value={mode} options={options(composition)} onChange={setMode} />
          </div>
          {preserve ? (
            <p className={styles.skuInstruction}>
              <strong>自动按每行商品名添加</strong>　{skuSubjectInstruction(firstName || "商品名称")}
            </p>
          ) : (
            <p>按共同场景调整商品位置、比例和视角，仍以各款商品图为准，保留颜色和结构。</p>
          )}
          <div className={styles.aiTextArea}>
            <Input.TextArea
              aria-label="共同场景描述"
              value={scene}
              maxLength={4000}
              autoSize={{ minRows: 3, maxRows: 8 }}
              placeholder={
                preserve
                  ? "只需描述想换的背景或风格，例如换成米色桌面，左侧有柔和窗光，背景简洁。"
                  : "描述背景、光线、道具与摆放，例如米色桌面，左侧柔和窗光，商品居中"
              }
              onChange={(e) => setScene(e.target.value)}
            />
          </div>
          {picker(refs)}
          <p>
            {preserve &&
              "以每行首图为准，要求保留主体颜色、细节、姿态和位置。模型无法保证像素完全一致，发布前请核对实物。"}
            仅使用有权使用的图片。参考图不提供商品事实，忽略截图账号、评论和营销内容。仅限成年人出镜。
          </p>
        </div>
      )}
      <div className={styles.skuCard}>
        {local ? (
          <p>预检后从商品原图开始，选区与修改要求只用于所选目标 SKU。</p>
        ) : (
          <>
            <strong>3　选择出图顺序</strong>
            {rows.length > 1 && (
              <Select
                aria-label="出图顺序"
                value={preview}
                onChange={setPreview}
                options={[
                  ...rows.map((r, i) => ({
                    value: i,
                    label: ["先试一张", codes[i], r.name.trim(), r.variant.trim()].filter(Boolean).join(" · "),
                  })),
                  { value: -1, label: "直接生成整批" },
                ]}
              />
            )}
            <p>
              {rows.length} 个 SKU，每款 1 张。
              {rows.length > 1 &&
                preview >= 0 &&
                "样图计入总数，确认后仅生成其余款。后续沿用场景规范，不传入样图中的商品。"}
            </p>
          </>
        )}
        <div className={styles.skuActions}>
          <Button type="primary" disabled={!!reason || uploading} loading={create.isPending} onClick={submit}>
            预检素材与费用
          </Button>
          {reason || "预检不调用生图模型"}
        </div>
        {create.error && <p className={styles.skuError}>{errorText(create.error)}</p>}
      </div>
    </section>
  );
}

function Result({
  output,
  code,
  version,
  actions,
  sourceLabel,
}: {
  output: Output;
  code: string;
  version: number;
  actions: React.ReactNode;
  sourceLabel?: string;
}) {
  const { notification } = App.useApp();
  const snapshot = output.generationSnapshot;
  const url = outputPreviewUrl(output);
  const units = snapshot?.aspectRatio && skuRatioUnits(snapshot.aspectRatio);
  const mismatch = units && output.width && output.height && output.width * units[1] !== output.height * units[0];
  const processing = snapshot?.skuProcessing;
  return (
    <div className={styles.skuResult}>
      <Image
        width={112}
        height={112}
        style={{ objectFit: "contain" }}
        alt={code + " 成图"}
        src={outputThumbnailUrl(output) ?? url}
        preview={{ src: url }}
      />
      <div>
        <b>版本 {version}</b>　
        <Button
          size="small"
          onClick={() =>
            void downloadOriginal(
              url,
              outputFileName(output, code + "_v" + version + "_" + output.id.slice(0, 8)),
            ).catch((error: unknown) => notification.error({ title: "下载失败", description: errorText(error) }))
          }
        >
          下载原图
        </Button>
        <p>
          {output.width && output.height ? "实际 " + output.width + " × " + output.height : "尺寸未核验"}
          {mismatch ? <span className={styles.skuError}> 与请求 {snapshot?.aspectRatio} 不符</span> : null}
          {processing?.padded && " · 已向外补边"}
          {processing &&
            " · " +
              { REFERENCE: "模型参考，请核对形状", CUTOUT: "原商品等比合成", MASK_LOCKED: "选区外原图保护" }[
                processing.protection
              ]}
        </p>
        {sourceLabel && <p>{sourceLabel}</p>}
        <div className={styles.skuActions}>{actions}</div>
        <details>
          <summary>查看实际素材与最终提示词</summary>
          <p>
            {[
              snapshot?.modelId,
              snapshot?.resolution,
              snapshot?.aspectRatio && "请求比例 " + snapshot.aspectRatio,
              snapshot?.size && "请求尺寸 " + snapshot.size,
              snapshot?.quality && "质量 " + snapshot.quality,
              snapshot?.outputFormat,
              snapshot?.inputFidelity && "输入保真 " + snapshot.inputFidelity,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {snapshot?.inputAssets?.map((a, i) => (
            <p key={a.id}>
              {i + 1} · {roles[a.role]} · {a.name} · {a.hash}
            </p>
          ))}
          {snapshot?.skuSource && (
            <p>
              来源 {snapshot.skuSource.outputId ?? snapshot.skuSource.assetId} · {snapshot.skuSource.hash} ·{" "}
              {snapshot.skuSource.message}
            </p>
          )}
          <pre>{snapshot?.compiledPrompt}</pre>
        </details>
      </div>
    </div>
  );
}

function Zip({ detail, ids }: { detail: ProjectDetail; ids: string[] }) {
  const create = useCreateExportJob(detail.id);
  const record = useExport(create.data?.export?.id);
  const ready = record.data?.status === "SUCCEEDED";
  const failed = record.data?.status === "FAILED" || create.isError || record.isError;
  if (ready) return <a href={exportDownloadUrl(record.data!)}>下载 ZIP（{ids.length} 张）</a>;
  return (
    <div className={styles.skuActions}>
      <Button
        loading={create.isPending || (!!create.data && !failed)}
        onClick={() => create.mutate({ outputIds: ids, platformTargets: detail.platformTargets })}
      >
        导出各款最新成图 ZIP（{ids.length} 张）
      </Button>
      {failed && <span className={styles.skuError}>导出失败，请重试</span>}
    </div>
  );
}

function Review({ detail, batch, ratio, copy }: { detail: ProjectDetail; batch: SkuBatch; ratio: ProjectDetail["imageAspectRatio"]; copy: () => void }) {
  const client = useQueryClient();
  const { modal, notification } = App.useApp();
  const [editing, setEditing] = useState<EditSource>();
  const recolor = batch.composition === "RECOLOR";
  const local = !recolor && !batch.sceneDescription && !batch.sceneReferenceAssetIds.length;
  const rowLabel = (row: Sku) => recolor ? row.variant! : row.skuCode;
  const path = { batchId: batch.id };
  const history = new Map<string, Output[]>();
  for (const out of detail.outputs) {
    const snap = out.generationSnapshot;
    if (snap?.skuBatchId !== batch.id || !snap.skuId) continue;
    const versions = history.get(snap.skuId) ?? [];
    versions.push(out);
    history.set(snap.skuId, versions);
  }
  const ids = batch.skus.flatMap((s) => history.get(s.id)?.[0]?.id ?? []);
  const preview = batch.skus.find((s) => s.id === batch.previewSkuId);
  const ready = batch.skus.filter((s) => !s.jobId && s.status === "READY");
  const checked = !local && (batch.status === "PRECHECKED" || (ready.length > 0 && (!preview || !preview.jobId)));
  const remaining = !local && Boolean(preview && preview.status === "SUCCEEDED" && ready.length);
  const count = remaining || !preview ? ready.length : 1;
  const approved = !!preview && history.get(preview.id)?.[0]?.jobId === preview.jobId;
  const reviewRows = preview ? [preview, ...batch.skus.filter((row) => row.id !== preview.id)] : batch.skus;
  const mutate = useMutation({
    mutationFn: async (plan: { retry: Sku } | { confirm: Confirm }) => {
      if ("retry" in plan)
        return (
          await unwrap(
            api.POST("/sku-batches/{batchId}/skus/{skuId}/retry", {
              params: { path: { ...path, skuId: plan.retry.id } },
              body: { authorizeCharges: true, previousJobId: plan.retry.jobId!, expectedAspectRatio: ratio },
            }),
          )
        ).batch;
      return (await unwrap(api.POST("/sku-batches/{batchId}/confirm", { params: { path }, body: plan.confirm }))).batch;
    },
    onSettled: () => client.invalidateQueries({ queryKey: qk.project(detail.id) }),
    onError: (error) => notification.error({ title: "提交失败", description: errorText(error) }),
  });
  const action = remaining
    ? "确认样图，生成其余款"
    : preview
      ? "只生成样图"
      : ready.length < batch.skus.length
        ? "生成未提交款"
        : "整批生成";
  function authorize(row?: Sku) {
    const n = row ? 1 : count;
    modal.confirm({
      title: (row ? "重做 " + rowLabel(row) : action) + " · " + n + " 张",
      content: (
        <div>
          <p>
            {batch.preflight.modelId} · {batch.imageResolution} · {ratio === "AUTO" ? "自动" : ratio}
          </p>
          <p>{charge}</p>
          {remaining && !row && <p>已核对样图。沿用场景要求，仅发送各款自己的商品图和共同参考。</p>}
          {row && <p>保留此前的结果和提示词。此次重做会再次计费。</p>}
          {row?.source && (
            <p>
              {describe(row.source)}。
              {ratioNotice(
                ratio,
                detail.outputs.find((o) => o.id === row.source?.outputId)?.width,
                detail.outputs.find((o) => o.id === row.source?.outputId)?.height,
              )}
              {row.source.segmentationModelId && "将沿用分割模型，可能额外计费。"}
            </p>
          )}
        </div>
      ),
      okText: "授权生成 " + n + " 张",
      cancelText: "取消",
      onOk: () =>
        mutate.mutateAsync(
          row
            ? { retry: row }
            : {
                confirm: {
                  action: remaining ? "REMAINING" : preview ? "PREVIEW" : "DIRECT",
                  authorizeCharges: true,
                  imageCount: n,
                  expectedAspectRatio: ratio,
                  ...(remaining ? { previewJobId: preview!.jobId! } : {}),
                },
              },
        ),
    });
  }
  const describe = (ref: NonNullable<Sku["source"]>) => {
    const versions = history.get(ref.skuId) ?? [];
    const index = versions.findIndex((o) => o.id === ref.outputId);
    const name = ref.assetId
      ? "原图 " + (batch.preflight.assets.find((a) => a.id === ref.assetId)?.name ?? ref.assetId.slice(0, 8))
      : index >= 0
        ? "版本 " + (versions.length - index)
        : "成图 " + ref.outputId?.slice(0, 8);
    return (
      (ref.kind === "LOCAL" ? "局部编辑自 " : "模板 ") +
      ref.skuCode +
      " · " +
      name +
      " · 同次授权 " +
      ref.runId.slice(0, 8)
    );
  };
  function template(row: Sku, out: Output, version: number) {
    const targets = batch.skus.filter((s) => s.id !== row.id);
    const requestId = randomUuid();
    const segment = availableSegment(detail);
    modal.confirm({
      title: "以 " + row.skuCode + " 版本 " + version + " 为模板",
      content: (
        <>
          <img src={outputPreviewUrl(out)} width={112} alt="所选场景模板" />
          <p>{ratioNotice(ratio, out.width, out.height)}</p>
          <p>
            生成 {targets.length} 张，保留原版本。目标为 {targets.map((s) => s.skuCode).join("、")}。
          </p>
          <p>模板提供背景、光照、视角及构图。每款以自己的首张商品图为准，优先使用透明商品图等比合成。</p>
          <p>
            {segment
              ? "使用 " + segment + " 提取商品轮廓和模板位置，每款最多额外计费两次分割。"
              : "未配置单主体分割。透明商品缺少模板轮廓时居中放置，普通商品图由模型参考生成，可能出现形状偏差。"}
          </p>
          <p>{charge}</p>
        </>
      ),
      okText: "授权生成 " + targets.length + " 张",
      cancelText: "取消",
      onOk: () =>
        mutate.mutateAsync({
          confirm: {
            action: "TEMPLATE",
            templateOutputId: out.id,
            requestId,
            authorizeCharges: true,
            imageCount: targets.length,
            expectedAspectRatio: ratio,
            segmentationModelId: segment,
          },
        }),
    });
  }
  function versionCard(row: Sku, out: Output, version: number) {
    const ref = out.generationSnapshot?.skuSource;
    const label = rowLabel(row) + " · 版本 " + version;
    return (
      <Result
        key={out.id}
        output={out}
        code={recolor ? row.name + "_" + rowLabel(row) : row.skuCode}
        version={version}
        sourceLabel={ref ? describe(ref) : undefined}
        actions={
          <>
            <Button
              size="small"
              disabled={changed || mutate.isPending}
              onClick={() =>
                setEditing({ row, kind: "OUTPUT", label, image: { id: out.id, url: outputPreviewUrl(out) } })
              }
            >
              局部编辑
            </Button>
            {!recolor && batch.skus.length > 1 && (
              <Button
                size="small"
                disabled={changed || mutate.isPending || batch.skus.some((s) => s.id !== row.id && !canSubmitSku(s))}
                onClick={() => template(row, out, version)}
              >
                以此版本为模板，生成其他所有 SKU
              </Button>
            )}
          </>
        }
      />
    );
  }
  const missing = batch.preflight.assets.filter(
    (a) => !detail.assets.some((x) => x.id === a.id && x.hash === a.hash && x.role === a.role),
  );
  const changed =
    batch.preflight.modelId !== detail.imageModelId || batch.preflight.providerId !== detail.imageProviderId;
  const needsInput = (id: string) =>
    batch.sceneReferenceAssetIds.includes(id) ||
    batch.skus.some((row) => row.status === "READY" && row.assetIds.includes(id));
  const blocked = batch.status === "DRAFT" || changed || missing.some((a) => needsInput(a.id));
  return (
    <section className={styles.skuStack}>
      <div className={styles.skuCard}>
        <div className={styles.skuActions}>
          <Tag color={blocked ? "red" : "blue"}>{status[batch.status]}</Tag>
          <strong>
            {recolor ? batch.skus[0]!.name + " · " + batch.skus.length + " 色 × 1 张" : category[batch.category] + " · " + batch.skus.length + " 款 × 1 张"}
          </strong>
          <Button onClick={copy}>复制修改并重检</Button>
        </div>
        <p>
          {batch.composition === "RECOLOR" ? "保留场景和商品结构，仅换色" : composition[batch.composition]} · {batch.preflight.modelId ?? "未设置模型"} · 输入上限{" "}
          {batch.preflight.limit} 张 · {batch.imageResolution} · {ratio === "AUTO" ? "自动" : ratio}
        </p>
        <div>{recolor ? "原色 " + batch.preflight.originalColor + " → " + batch.skus.map(rowLabel).join("、")
          : local ? "商品局部编辑" : batch.sceneDescription || "仅使用场景参考"}</div>
        {[...new Set(batch.skus.map((row) => row.source?.runId))].map((run) => {
          if (!run) return null;
          const group = batch.skus.filter((row) => row.source?.runId === run);
          const ref = group[0]!.source!;
          return (
            <p key={run}>
              {describe(ref)} · 成功 {group.filter((s) => s.status === "SUCCEEDED").length}/{group.length} · 失败或取消{" "}
              {group.filter((s) => s.status === "FAILED" || s.status === "CANCELLED").length}
            </p>
          );
        })}
        {checked && (
          <p>输入上限按模型声明或系列图规则估算，实际支持情况以供应商为准。建议先试一张，检查颜色、细节和构图。</p>
        )}
        {checked && batch.preflight.limit === 1 && (
          <p>当前模型仅能使用一张商品图，场景只能依靠文字控制，跨款构图可能有差异。</p>
        )}
        {remaining && <p>请核对下方样图的商品颜色、结构和场景。确认后沿用场景规范，其他款仍使用各自的商品图。</p>}
        <p>
          预计共 {batch.estimatedCost.imageCount} 张，已有成图 {ids.length} 款。{charge}
        </p>
        {blocked && (
          <p className={styles.skuError}>
            {changed ? "项目生图模型已更换。" : ""}
            {missing.length ? "部分素材已失效。" : ""}当前不能整批提交，不会截断输入。请复制修改并重新预检。
          </p>
        )}
        {!blocked && (checked || remaining) && (
          <div className={styles.skuActions}>
            <Button
              type="primary"
              loading={mutate.isPending}
              disabled={remaining && !approved}
              onClick={() => authorize()}
            >
              {action}（{count} 张）
            </Button>
            {remaining && !approved && "正在读取样图"}
            {checked && preview && "样图 SKU · " + preview.skuCode}
          </div>
        )}
        {!!ids.length && <Zip key={ids.join()} ids={ids} detail={detail} />}
      </div>
      {editing && (
        <SkuLocalEdit
          key={editing.image.id}
          detail={detail}
          source={editing}
          batch={batch}
          close={() => setEditing(undefined)}
        />
      )}
      {reviewRows.map((row) => {
        const versions = history.get(row.id) ?? [];
        const inputs = [...row.assetIds, ...(row.source ? [] : batch.sceneReferenceAssetIds)];
        const redo =
          row.status === "SUCCEEDED" || ((row.status === "FAILED" || row.status === "CANCELLED") && row.retryable);
        const unavailable =
          changed ||
          missing.some((a) => (row.source?.kind === "LOCAL" ? a.id === row.source.assetId : inputs.includes(a.id)));
        return (
          <article className={styles.skuCard} key={row.id}>
            <div className={styles.skuActions}>
              <strong>
                {rowLabel(row)} · {row.name}
              </strong>
              {!recolor && row.variant}
              {preview?.id === row.id && <Tag>样图</Tag>}
              <Tag color={row.status === "SUCCEEDED" ? "green" : row.error ? "red" : "blue"}>
                {status[row.status]}
                {row.status === "RUNNING" ? " " + row.progress + "%" : ""}
              </Tag>
              {redo && (
                <Button size="small" disabled={unavailable || mutate.isPending} onClick={() => authorize(row)}>
                  {recolor ? "重做该颜色" : "重做该 SKU"}
                </Button>
              )}
            </div>
            {row.error && <p className={styles.skuError}>{row.error}</p>}
            {local && !row.source ? (
              <p>选择下方原图，框选或涂抹要更改的部位。</p>
            ) : row.source ? (
              <p>
                {describe(row.source)} · 授权比例 {row.requestedAspectRatio} · {row.source.message}
              </p>
            ) : (
              <p>
                {row.status === "BLOCKED" || (!row.jobId && blocked) ? "本次不发送" : "输入顺序"} · {inputs.length}{" "}
                张输入，预计出图 1 张
              </p>
            )}
            <Inputs ids={inputs} current={detail.assets} assets={batch.preflight.assets} />
            <div className={styles.skuActions}>
              {row.assetIds.map((id, i) => {
                const asset = detail.assets.find((a) => a.id === id);
                return (
                  asset && (
                    <Button
                      size="small"
                      key={id}
                      disabled={changed || batch.status === "DRAFT"}
                      onClick={() =>
                        setEditing({
                          row,
                          kind: "ASSET",
                          label: rowLabel(row) + " · 原图 " + (i + 1),
                          image: { id, url: assetPreviewUrl(asset) },
                        })
                      }
                    >
                      编辑商品原图 {i + 1}
                    </Button>
                  )
                );
              })}
            </div>
            {versions[0] && versionCard(row, versions[0], versions.length)}
            {versions.length > 1 && (
              <details>
                <summary>历史成图与提示词（{versions.length - 1}）</summary>
                {versions.slice(1).map((out, index) => versionCard(row, out, versions.length - index - 1))}
              </details>
            )}
          </article>
        );
      })}
    </section>
  );
}

/** 从项目批次列表恢复工作台，URL 固定选中批次，断开事件流后仍可通过 REST 收敛。 */
export function SkuBatchPanel({
  ratio,
  detail,
  selected,
  onSelect,
}: {
  detail: ProjectDetail;
  ratio: ProjectDetail["imageAspectRatio"];
  selected: string;
  onSelect: (id: string) => void;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const key = qk.skuBatches(detail.id);
  const query = useQuery({
    queryKey: key,
    queryFn: async () =>
      (await unwrap(api.GET("/projects/{projectId}/sku-batches", { params: { path: { projectId: detail.id } } })))
        .items,
    refetchInterval: (q) => (q.state.data?.some((b) => b.status === "RUNNING" || b.status === "QUEUED") ? 2000 : false),
  });
  const batches = query.data ?? [];
  const batch = selected === "latest" ? batches[0] : batches.find((b) => b.id === selected);
  useEffect(() => {
    if (selected === "latest" && query.isSuccess) onSelect(batch?.id ?? "new");
  }, [selected, query.isSuccess, onSelect, batch?.id]);
  const source = batches.find((b) => "copy-" + b.id === selected);
  const recolor = selected === "local" || (source ?? batch)?.composition === "RECOLOR";
  function onBatch(updated: SkuBatch) {
    client.setQueryData<SkuBatch[]>(key, (prev) => [updated, ...(prev ?? []).filter((b) => b.id !== updated.id)]);
    void client.invalidateQueries({ queryKey: qk.skuBatchHistory });
    if (updated.id !== selected) onSelect(updated.id);
    else void client.invalidateQueries({ queryKey: qk.project(detail.id) });
  }
  const pendingOutput = batch?.skus.some(
    (s) => s.status === "SUCCEEDED" && !detail.outputs.some((out) => out.jobId === s.jobId),
  );
  useEffect(() => {
    if (pendingOutput) void client.invalidateQueries({ queryKey: qk.project(detail.id), exact: true });
  }, [client, detail.id, pendingOutput, query.dataUpdatedAt]);
  return (
    <div className={styles.skuPanel}>
      <div className={styles.skuHeading}>
        <h2>{recolor ? "SKU统一场景与本体，裂变颜色" : "多 SKU 裂变场景"}</h2>
        <Tag color="blue">
          当前比例 {ratio === "AUTO" ? "自动" : ratio}
          {ratio !== detail.imageAspectRatio ? " · 正在保存" : ""}
        </Tag>
        <div className={styles.skuActions}>
          <Button icon={<Clock3 size={15} />} onClick={() => void navigate("/sku-batches")}>所有批次</Button>
          {selected !== "local" && <Button onClick={() => onSelect("local")}>{recolor ? "新建换色批次" : "SKU统一场景与本体，裂变颜色"}</Button>}
          <Button onClick={() => onSelect("new")} icon={<Plus size={15} />}>
            {recolor ? "新建多 SKU 裂变场景" : "新批次"}
          </Button>
        </div>
      </div>
      {query.isError && (
        <div role="alert">
          {errorText(query.error)} <Button onClick={() => void query.refetch()}>重新加载</Button>
        </div>
      )}
      <div inert={ratio !== detail.imageAspectRatio}>
        {query.isPending ? (
          "正在读取批次…"
        ) : recolor && (!batch || batch.status === "PRECHECKED" || batch.status === "DRAFT") ? (
          <SkuColorEditor key={selected} detail={detail} initial={source ?? batch} copy={!!source} onBatch={onBatch} />
        ) : batch ? (
          <Review key={batch.id} detail={detail} batch={batch} ratio={ratio} copy={() => onSelect("copy-" + batch.id)} />
        ) : source || selected === "new" || selected === "latest" ? (
          <Editor
            key={source?.id ?? selected}
            local={Boolean(source && !source.sceneDescription && !source.sceneReferenceAssetIds.length)}
            detail={detail}
            initial={source}
            onCreated={onBatch}
          />
        ) : (
          "当前项目中没有此批次"
        )}
      </div>
    </div>
  );
}
