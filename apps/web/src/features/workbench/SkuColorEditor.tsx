import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { App, Button, Image, Input, Modal, Select } from "antd";
import { Check, ImagePlus, Plus, RotateCcw, WandSparkles } from "lucide-react";
import type { ProjectDetail, SkuBatch } from "../../api/adapters/projectDetail";
import { api, unwrap } from "../../api/client";
import { useUploadAsset } from "../../api/hooks/useAssets";
import { useCopywritingResult, useCreateCopywritingJob } from "../../api/hooks/useCopywriting";
import { useJob } from "../../api/hooks/useJobs";
import { assetPreviewUrl } from "../../lib/assetUrl";
import { errorText } from "../../lib/errorText";
import { jobErrorText } from "../../lib/jobError";
import { randomUuid } from "../../lib/randomUuid";
import styles from "./workbench.module.css";
import css from "./SkuColorEditor.module.css";

const presets = new Map([
  ["暖色", "linear-gradient(120deg, #ffe19c, #f39447)"], ["白色", "#f6f5ef"],
  ["彩色", "conic-gradient(#ed7373, #f6ca63, #75cb90, #68aaff, #bd8afb, #ed7373)"], ["蓝色", "#568ff0"],
  ["紫色", "#ab80ef"], ["粉色", "#f499bd"], ["绿色", "#52bb82"], ["红色", "#eb5f59"],
]);
const colorKey = (color: string) => color.normalize("NFKC").toLowerCase();
const uniqueColors = (values: string[]) => [...new Map(values.map((color) => [colorKey(color), color])).values()];

export function colorPrompt(originalColor: string | undefined, row: Pick<SkuBatch["skus"][number], "name" | "variant" | "assetIds">) {
  const target = row.variant;
  const color = target === "暖色" ? "暖色（柔和的暖黄偏琥珀色）"
    : target === "彩色" ? "彩色（在同一件商品上自然分布多种协调的颜色）" : target;
  const lighting = /灯|灯串|灯带|灯泡|灯具|灯饰|霓虹|发光|光带|氛围灯|LED|light|lamp|neon|glow/i.test(row.name);
  return [
    "以第一张商品原图为底图，生成一张「" + row.name + "」的换色商品图。" +
      (row.assetIds.length > 1 ? "其余图片仅用于核对商品细节。" : ""),
    "将商品主色从「" + (originalColor || "原图中可见的商品原色") + "」改成「" + color + "」。" +
      (lighting ? "若原图中灯光已点亮，将灯珠或发光部位改为目标色，并同步更新由这些灯产生的光晕、投射光和环境反射。光线要按原图灯串的位置、发光强弱和照射距离，合理落在邻近地面、背景、窗帘、椅面及其他可见物体上；地面与有光泽表面呈现相应反射，织物、木材等哑光表面呈现柔和的局部染光。彩色灯串保留各灯珠自然分布的颜色，并让不同颜色的光在邻近区域柔和叠加。保留原有亮度层次、灯体材质、灯罩结构和线材原色。若原图未点亮，只替换主体表面原色，不虚构发光效果。"
        : "只替换主体表面的主色，保留原有材质、纹理、明暗层次、印花、标识和其他配件的颜色。"),
    lighting
      ? "保持商品的造型、数量、尺寸比例、位置和拍摄角度不变；保持场景、背景和道具的位置、结构、纹理及固有颜色不变，仅让灯光实际照到的区域随目标灯色产生符合距离与材质的局部明暗、色彩和反射变化，未受灯光影响的区域保持原样。不要残留与新灯色冲突的旧色光晕，不要给整张图片套统一色彩滤镜。不要拼图或添加文字、水印、新物体。"
      : "保持商品的造型、数量、尺寸比例、位置和拍摄角度不变。保持原图背景、道具、光影与构图一致，避免全图偏色。不要拼图或添加文字、水印、新物体。",
    "仅使用授权素材，如有人物仅限衣着完整的成年人。",
  ].join("\n");
}

function ColorDialog({ batch, detail, open, close, onBatch }: {
  batch: SkuBatch;
  detail: ProjectDetail;
  open: boolean;
  close: () => void;
  onBatch: (batch: SkuBatch) => void;
}) {
  const [edits, setEdits] = useState<Record<string, string>>({});
  const prompts = batch.skus.map((row) => ({ skuId: row.id, prompt: edits[row.id] ?? colorPrompt(batch.preflight.originalColor, row) }));
  const { modelId, providerId, assets } = batch.preflight;
  const changed = modelId !== detail.imageModelId || providerId !== detail.imageProviderId ||
    batch.imageAspectRatio !== detail.imageAspectRatio || batch.imageResolution !== detail.imageResolution ||
    assets.some((a) => !detail.assets.some((x) => x.id === a.id && x.hash === a.hash && x.role === a.role));
  const problem = batch.skus.find((row) => row.error)?.error ?? (changed ? "模型、比例或素材有变化，请返回重新预检。" : "");
  const generate = useMutation({
    mutationFn: () => unwrap(api.POST("/sku-batches/{batchId}/confirm", {
      params: { path: { batchId: batch.id } },
      body: {
        action: "DIRECT", authorizeCharges: true, expectedAspectRatio: batch.imageAspectRatio,
        imageCount: prompts.length, colorPrompts: prompts,
      },
    })),
    onSuccess: (result) => onBatch(result.batch),
  });
  const empty = prompts.some(({ prompt }) => !prompt.trim());
  return (
    <Modal
      open={open}
      width={740}
      title="预检素材与费用"
      onCancel={() => { if (!generate.isPending) close(); }}
      cancelText="返回修改"
      cancelButtonProps={{ disabled: generate.isPending }}
      okText={"生成 " + prompts.length + " 张"}
      okButtonProps={{ disabled: !!problem || empty || batch.status !== "PRECHECKED" }}
      confirmLoading={generate.isPending}
      onOk={() => generate.mutate()}
    >
      <div className={css.summary}>
        <Image width={68} height={68} style={{ objectFit: "contain" }} src={assetPreviewUrl(assets[0]!)} alt="商品主图" />
        <div>
          <strong>{batch.skus[0]!.name} · 原色 {batch.preflight.originalColor}</strong>
          <p>{assets.length} 张输入图 · {modelId || "未设置模型"} · {batch.imageResolution} · {batch.imageAspectRatio === "AUTO" ? "自动比例" : batch.imageAspectRatio}</p>
          <p>预计生成 {batch.estimatedCost.imageCount} 张，每色 1 张。供应商未提供单价，按实际用量计费。</p>
        </div>
      </div>
      <p className={css.hint}>可逐色修改提示词。点击生成后才会提交生图请求。</p>
      <div className={css.prompts}>
        {batch.skus.map((row, index) => (
          <div key={row.id}>
            <div className={css.row}>
              <strong>{row.variant}</strong>
              <Button type="text" size="small" icon={<RotateCcw size={13} />} disabled={generate.isPending || prompts[index]!.prompt === colorPrompt(batch.preflight.originalColor, row)}
                onClick={() => setEdits({ ...edits, [row.id]: colorPrompt(batch.preflight.originalColor, row) })}>恢复默认</Button>
            </div>
            <Input.TextArea
              aria-label={row.variant + "提示词"}
              maxLength={4000}
              disabled={generate.isPending}
              value={prompts[index]!.prompt}
              rows={6}
              onChange={(event) => setEdits({ ...edits, [row.id]: event.target.value })}
            />
          </div>
        ))}
      </div>
      {(problem || empty || generate.error) && (
        <p role="alert" className={styles.skuError}>{problem || (empty ? "每种颜色都需要填写提示词。" : errorText(generate.error))}</p>
      )}
    </Modal>
  );
}

/** 同一组商品图只识别一次，每个选中的颜色对应一行独立授权的生图任务。 */
export function SkuColorEditor({ detail, initial, copy, onBatch }: {
  detail: ProjectDetail;
  initial?: SkuBatch;
  copy: boolean;
  onBatch: (batch: SkuBatch) => void;
}) {
  const { notification } = App.useApp();
  const first = initial?.skus[0];
  const [ids, setIds] = useState(first?.assetIds ?? []);
  const [name, setName] = useState(first?.name ?? "");
  const [original, setOriginal] = useState(initial?.preflight.originalColor ?? "");
  const [kind, setKind] = useState<SkuBatch["category"]>(initial?.category ?? "GENERAL");
  const [colors, setColors] = useState(() => initial?.skus.map((s) => s.variant!) ?? []);
  const [custom, setCustom] = useState(() => colors.filter((color) => !presets.has(color)));
  const [input, setInput] = useState("");
  const submitButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(Boolean(initial && !copy));
  const [jobId, setJobId] = useState<string>();
  const upload = useUploadAsset();
  const classify = useCreateCopywritingJob(detail.id);
  const job = useJob(detail.id, jobId);
  const result = useCopywritingResult(jobId, job.data?.status === "SUCCEEDED");
  const assets = detail.assets.filter((asset) => asset.role === "PRODUCT_TRUTH" && asset.mimeType.startsWith("image/"));
  const primary = assets.find((asset) => asset.id === ids[0]);
  const missing = ids.some((id) => !assets.some((a) => a.id === id));
  const recognizing = classify.isPending || !!jobId;
  const addImages = useMutation({
    mutationFn: async (files: File[]) => {
      if (!files.length || files.some((file) => !file.type.startsWith("image/"))) throw new Error("请选择商品图片");
      if (files.length + ids.length > 6) throw new Error("最多可选 6 张图片，请先移除多余的图片");
      const next = new Set(ids);
      for (const file of files) {
        const asset = await upload.mutateAsync({ projectId: detail.id, file, kind: "PRODUCT", purpose: "SKU" });
        if (asset.role !== "PRODUCT_TRUTH") throw new Error("该图片已用作参考图，请选择商品原图");
        next.add(asset.id);
        changeImages([...next]);
      }
    },
    onError: (error) => notification.error({ title: "上传失败", description: errorText(error) }),
  });
  function changeImages(next: string[]) {
    if (ids.join() === next.join()) return;
    setIds(next);
    if (ids[0] === next[0]) return;
    setName("");
    setOriginal("");
    setKind("GENERAL");
  }
  function recognize() {
    classify.mutate({
      target: "SKU_CLASSIFY", regenerationKey: randomUuid(),
      skuRows: [{ name: "", variant: "" }], skuImages: [{ rowIndex: 0, assetIds: ids }],
    }, {
      onSuccess: (created) => setJobId(created.id),
      onError: (error) => notification.error({ title: "识别提交失败", description: errorText(error) }),
    });
  }
  useEffect(() => {
    if (!jobId) return;
    const failed = job.data?.status === "FAILED" || job.data?.status === "CANCELLED";
    if (failed || job.error || result.error) {
      notification.error({ title: "AI 识别失败", description: failed ? jobErrorText(job.data!) ?? "请重试" : errorText(job.error ?? result.error) });
      setJobId(undefined);
      return;
    }
    if (!result.data) return;
    try {
      const { rows } = JSON.parse(result.data.content);
      const row = rows?.[0];
      if (rows?.length !== 1 || row?.rowIndex !== 0 || typeof row.productType !== "string" || !row.productType.trim() ||
          typeof row.originalColor !== "string" || !["GENERAL", "PHONE", "APPAREL", "COMPUTER", "PET"].includes(row.category))
        throw new Error("无效的识别结果");
      setName(row.productType.trim());
      setOriginal(row.originalColor.trim());
      setKind(row.category);
      if (!row.originalColor.trim()) notification.warning({ title: "无法判断商品原色，请手动补充" });
    } catch {
      notification.error({ title: "无法读取商品和原色，请重新识别或手动填写" });
    } finally {
      setJobId(undefined);
    }
  }, [jobId, job.data, job.error, result.data, result.error, notification]);

  const palette = [...presets.keys(), ...custom];
  const pending = input.split(/[,，、；;\n]/).map((s) => s.trim()).filter(Boolean)
    .map((color) => palette.find((option) => colorKey(option) === colorKey(color)) ?? color);
  const selected = uniqueColors([...colors, ...pending]);
  function addColors() {
    if (!input) return;
    setColors(selected);
    setCustom(uniqueColors([...custom, ...pending.filter((color) => !presets.has(color))]));
    setInput("");
  }
  const reason = !ids.length ? "请先上传或选择商品图" : missing ? "请移除已失效的图片"
    : !name.trim() || !original.trim() ? "请识别或填写商品名称和原色"
    : !selected.length ? "请至少选择一种目标颜色" : selected.length > 100 ? "一次最多生成 100 种颜色" : "";
  const precheck = useMutation({
    mutationFn: () => unwrap(api.POST("/projects/{projectId}/sku-batches", {
      params: { path: { projectId: detail.id } },
      body: {
        category: kind, composition: "RECOLOR", originalColor: original.trim(), sceneDescription: "",
        imageAspectRatio: detail.imageAspectRatio, imageResolution: detail.imageResolution,
        skus: selected.map((variant) => ({ name: name.trim(), variant, assetIds: ids })),
      },
    })),
    onSuccess: ({ batch }) => onBatch(batch),
    onError: (error) => notification.error({ title: "预检失败", description: errorText(error) }),
  });
  const busy = addImages.isPending || recognizing || precheck.isPending;
  const unchanged = initial && !copy && initial.status === "PRECHECKED" && initial.imageAspectRatio === detail.imageAspectRatio &&
    initial.imageResolution === detail.imageResolution && initial.preflight.modelId === detail.imageModelId &&
    initial.preflight.providerId === detail.imageProviderId && initial.preflight.originalColor === original.trim() &&
    first?.name === name.trim() && first.assetIds.join() === ids.join() && initial.category === kind &&
    initial.skus.length === selected.length && initial.skus.every((row, i) => row.variant === selected[i]);
  return (
    <section className={styles.skuStack}>
      <div className={styles.skuCard}>
        <div className={css.row}>
          <strong>1　识别商品与原色</strong>
          <span>第一张为主图，其余用于核对细节，最多 6 张</span>
        </div>
        <div className={css.product}>
          <label className={css.drop} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
            event.preventDefault();
            if (!busy) addImages.mutate(Array.from(event.dataTransfer.files));
          }}>
            {primary ? <img src={assetPreviewUrl(primary)} alt="商品主图" /> : <ImagePlus size={26} />}
            <span>{addImages.isPending ? "正在上传…" : primary ? "添加细节图" : "点击上传或拖入商品图"}</span>
            <input type="file" accept="image/*" multiple disabled={busy} aria-label="上传商品图" onChange={(event) => {
              if (event.target.files?.length) addImages.mutate(Array.from(event.target.files));
              event.target.value = "";
            }} />
          </label>
          <div className={css.fields}>
            <div className={css.pick}>
              <Select mode="multiple" aria-label="选择商品图" maxCount={6} maxTagCount="responsive" placeholder="从项目中选择商品图"
                style={{ minWidth: 0, flex: 1 }} disabled={busy} value={ids} onChange={changeImages}
                options={assets.map((a) => ({ label: a.originalName ?? a.id, value: a.id }))} />
              <Button onClick={recognize} icon={<WandSparkles size={15} />} loading={recognizing} disabled={!primary || missing || busy}>
                AI 识别并填写
              </Button>
            </div>
            <div className={css.inputs}>
              <label>商品名称<Input value={name} aria-label="商品名称" disabled={busy} maxLength={160} placeholder="识别后自动填写，可修改" onChange={(e) => setName(e.target.value)} /></label>
              <label>商品原色<Input value={original} aria-label="商品原色" disabled={busy} maxLength={100} placeholder="识别后自动填写，可修改" onChange={(e) => setOriginal(e.target.value)} /></label>
            </div>
          </div>
        </div>
      </div>
      <div className={styles.skuCard}>
        <div className={css.row}>
          <strong>2　选择目标颜色</strong>
          <span>可多选，每种颜色生成 1 张图</span>
        </div>
        <div className={css.palette} role="group" aria-label="目标颜色">
          {palette.map((color) => {
            const active = colors.includes(color);
            return (
              <button key={color} type="button" aria-pressed={active} disabled={precheck.isPending}
                onClick={() => setColors((prev) => prev.includes(color) ? prev.filter((v) => v !== color) : [...prev, color])}>
                {presets.has(color) && <i style={{ background: presets.get(color) }} />}
                {color}{active && <Check size={13} />}
              </button>
            );
          })}
        </div>
        <div className={styles.skuActions}>
          <Input value={input} aria-label="自定义颜色" maxLength={100} disabled={precheck.isPending} className={css.custom}
            placeholder="自定义颜色，如雾霾蓝、香槟金" onChange={(event) => setInput(event.target.value)}
            onPressEnter={(event) => { if (!event.nativeEvent.isComposing) addColors(); }}
            onBlur={(event) => {
              // 随点击预检一起提交，避免新增色块挤动按钮而丢失这次点击。
              if (event.relatedTarget !== submitButton.current) addColors();
            }} />
          <Button icon={<Plus size={14} />} onClick={addColors} disabled={!input.trim() || precheck.isPending}>添加颜色</Button>
          <span>回车或移开焦点自动选中</span>
        </div>
        <div className={css.footer}>
          <div aria-live="polite">{reason || <>已选 <b>{selected.length}</b> 种颜色，预计生成 <b>{selected.length}</b> 张图</>}</div>
          <Button ref={submitButton} type="primary" loading={precheck.isPending} disabled={!!reason || busy} onClick={() => {
            addColors();
            if (unchanged) setOpen(true);
            else precheck.mutate();
          }}>预检素材与费用</Button>
        </div>
      </div>
      {initial && !copy && <ColorDialog batch={initial} detail={detail} open={open} close={() => setOpen(false)} onBatch={onBatch} />}
    </section>
  );
}
