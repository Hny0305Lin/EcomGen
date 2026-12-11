import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Alert, App, Button, Checkbox, Collapse, Image, Input, Modal, Progress, Select, Spin, Tag } from "antd";
import { UploadCloud } from "lucide-react";
import { defaultSeriesShotIds, isSeriesTruth, SERIES_SHOTS, SERIES_SOURCE_LABELS, type ReferenceSeriesInput, type SeriesEvidence, type SeriesSourceRole } from "@ecomgen/contracts";
import type { Asset, Job, Output, ProjectDetail, StoryboardItem } from "../../api/adapters/projectDetail";
import { useUploadAsset } from "../../api/hooks/useAssets";
import { useCreateGenerationJobs } from "../../api/hooks/useGeneration";
import { useCancelJob, useRetryJob } from "../../api/hooks/useJobs";
import { useCreatePlanningJob } from "../../api/hooks/usePlanning";
import { useConfirmStoryboard, useUpdateStoryboardItem } from "../../api/hooks/useStoryboard";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import { errorText } from "../../lib/errorText";
import { randomUuid } from "../../lib/randomUuid";
import { jobErrorText } from "../../lib/jobError";
import { downloadOriginal, outputFileName } from "../../lib/downloadImage";
import { ResultsWorkspace } from "./ResultsWorkspace";
import styles from "./referenceSeries.module.css";

interface SourceRow {
  key: string;
  name: string;
  url: string;
  role: SeriesSourceRole;
  file?: File;
  asset?: Asset;
}
type Evidence = Omit<SeriesEvidence, "assetId"> & { sourceKey: string };
const ROLE_OPTIONS = Object.entries(SERIES_SOURCE_LABELS).map(([value, label]) => ({ value: value as SeriesSourceRole, label }));
const activeJob = (job: Job | undefined) => job?.status === "QUEUED" || job?.status === "RUNNING";
const canAnnotate = (role: SeriesSourceRole) => isSeriesTruth(role) && role !== "TRY_ON";

function suggestedRole(name: string, first: boolean): SeriesSourceRole {
  if (/背面|反面|\bback\b/i.test(name)) return "BACK";
  if (/微距|细节|\bdetail\b|\bmacro\b/i.test(name)) return "DETAIL";
  if (/试穿|上身|try[-_ ]?on/i.test(name)) return "TRY_ON";
  if (/正面|\bfront\b/i.test(name) ) return "FRONT";
  if (first) return "PRODUCT";
  return "STYLE";
}

export function ReferenceSeriesWorkspace({ detail, batchId, onBatch }: { detail: ProjectDetail; batchId: string | null; onBatch: (id: string | null) => void }) {
  const plans = detail.jobs.filter((job) => job.type === "PLAN" && job.referenceSeries);
  const [submittedId, setSubmittedId] = useState<string>();
  const openSubmitted = (id: string) => { setSubmittedId(id); onBatch(id); };
  const chosen = batchId === "new" ? undefined : (batchId ? plans.find((plan) => plan.id === batchId) : plans[0]);
  return (
    <section className={styles.workspace}>
      <header className={styles.heading}>
        <div><h1>参考图生成系列图</h1><p>用同款商品与参考素材生成独立分镜，按详情页阅读顺序交付。</p></div>
        {plans.length ? <div className={styles.actions}>
          <Select aria-label="系列批次" value={chosen?.id} placeholder="历史批次" options={plans.map((plan) => ({ value: plan.id, label: new Date(plan.createdAt).toLocaleString() }))} onChange={onBatch} />
          <Button onClick={() => onBatch("new")}>新建系列</Button>
        </div> : null}
      </header>
      {chosen ? <SeriesBatch key={chosen.id} detail={detail} plan={chosen} onBatch={openSubmitted} />
        : batchId && batchId === submittedId ? <Spin aria-label="正在加载已提交的系列" />
          : <SeriesForm key={detail.id} detail={detail} onBatch={openSubmitted} />}
    </section>
  );
}

function SeriesForm({ detail, onBatch }: { detail: ProjectDetail; onBatch: (id: string) => void }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<SourceRow[]>([]);
  const [instruction, setInstruction] = useState("");
  const [family, setFamily] = useState<ReferenceSeriesInput["family"]>(() => !detail.category || /服|女装|男装|内衣|裙|apparel|clothing|fashion/i.test(detail.category) ? "APPAREL" : "GENERAL");
  const [shotIds, setShotIds] = useState(() => defaultSeriesShotIds(family));
  const [genericModel, setGenericModel] = useState(false);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);
  const submitting = useRef(false);
  const upload = useUploadAsset();
  const planning = useCreatePlanningJob(detail.id);
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const addFiles = (files: FileList | null) => {
    if (!files?.length || submitting.current) return;
    const images = [...files].filter((file) => file.type.startsWith("image/"));
    if (rows.length + images.length > 6) { void message.warning("本次最多选择六张素材"); return; }
    const added = images.map((file, index) => {
      const url = URL.createObjectURL(file);
      urls.current.push(url);
      return { key: randomUuid(), name: file.name, url, role: suggestedRole(file.name, rows.length + index === 0), file };
    });
    setRows((current) => [...current, ...added]);
  };
  const addAsset = (assetId: string) => {
    const asset = detail.assets.find((entry) => entry.id === assetId);
    if (!asset || rows.length >= 6) return;
    const name = asset.originalName ?? "项目素材";
    setRows((current) => [...current, { key: assetId, name, url: assetPreviewUrl(asset), role: asset.role === "PRODUCT_TRUTH" ? suggestedRole(name, true) : "STYLE", asset }]);
  };
  const selectRole = (key: string, role: SeriesSourceRole) => {
    setRows((current) => current.map((row) => row.key === key ? { ...row, role } : row));
    if (!canAnnotate(role)) setEvidence((current) => current.filter((entry) => entry.sourceKey !== key));
  };
  const truthCount = rows.filter((row) => isSeriesTruth(row.role)).length;
  const validCount = rows.length >= 3 && truthCount >= 1 && (rows.length < 6 || truthCount === 1);
  const modelsReady = Boolean(detail.reasoningModelId && detail.imageModelId);
  const canSubmit = validCount && modelsReady && Boolean(instruction.trim()) && shotIds.length > 0;
  const doSubmit = async (autoGenerate: boolean) => {
    if (submitting.current || !canSubmit) return;
    if (evidence.some((entry) => !entry.sourceKey || !entry.label.trim())) { setFailure("请填完每条标注，或移除未完成的标注"); return; }
    submitting.current = true;
    setBusy(true);
    setFailure("");
    try {
      const ids = new Map<string, string>();
      const sources: ReferenceSeriesInput["sources"] = [];
      for (const row of rows) {
        const asset = row.asset ?? await upload.mutateAsync({ projectId: detail.id, file: row.file!, kind: isSeriesTruth(row.role) ? "PRODUCT" : "REFERENCE" });
        ids.set(row.key, asset.id);
        sources.push({ assetId: asset.id, role: row.role });
        if (!row.asset) setRows((current) => current.map((entry) => entry.key === row.key ? { ...entry, asset } : entry));
      }
      const result = await planning.mutateAsync({ userInstruction: instruction.trim(), referenceSeries: {
        sources, evidence: evidence.map(({ sourceKey, ...rest }) => ({ ...rest, assetId: ids.get(sourceKey)! })), autoGenerate, family, genericModel, shotIds,
      } });
      onBatch(result.id);
    } catch (error) { setFailure(errorText(error)); }
    finally { submitting.current = false; setBusy(false); }
  };

  return <div className={styles.form}>
    <section className={styles.panel}>
      <h2>商品和参考素材</h2>
      <p>拖入 3–5 张图，或选择一张商品图加五张参考图。为参考人物标注「同款成人试穿」或「成人模特参考」前，请确认使用权限。</p>
      <button type="button" className={styles.drop} disabled={busy} onClick={() => fileInput.current?.click()}
        onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files); }}>
        <UploadCloud size={22} aria-hidden /> <span>拖入或选择图片</span>
      </button>
      <input ref={fileInput} type="file" aria-label="上传系列图素材" multiple accept="image/*" hidden onChange={(event) => { addFiles(event.currentTarget.files); event.currentTarget.value = ""; }} />
      <Select aria-label="添加项目素材" placeholder="添加项目已有素材" disabled={busy || rows.length === 6} value={null}
        options={detail.assets.filter((asset) => !rows.some((row) => row.asset?.id === asset.id)).map((asset) => ({ value: asset.id, label: asset.originalName ?? asset.id }))} onChange={addAsset} />
      <div className={styles.sources}>{rows.map((row) => <article className={styles.source} key={row.key}>
        <img src={row.url} alt={row.name} />
        <div className={styles.sourceFields}>
          <span title={row.name}>{row.name}</span>
          <Select aria-label={`${row.name} 用途`} value={row.role} disabled={busy} onChange={(role) => selectRole(row.key, role)} options={ROLE_OPTIONS.filter(({ value }) => !row.asset || isSeriesTruth(value) === (row.asset.role === "PRODUCT_TRUTH"))} />
        </div>
        <Button disabled={busy} type="text" size="small" onClick={() => { setRows((current) => current.filter((entry) => entry.key !== row.key)); setEvidence((current) => current.filter((entry) => entry.sourceKey !== row.key)); }}>移除</Button>
      </article>)}</div>
      {rows.length && !validCount ? <p className={styles.status}>已选 {rows.length} 张，其中 {truthCount} 张同款图。请检查数量和素材角色。</p> : null}
      <h3>细节与结构标注</h3>
      <p>选一张同款照片，在预览点选部位并填写可见结构，例如「领口包边」。两条标注分别生成两张细节图。</p>
      {evidence.map((entry, index) => {
        const source = rows.find((row) => row.key === entry.sourceKey);
        const update = (patch: Partial<Evidence>) => setEvidence((current) => current.map((value, at) => at === index ? { ...value, ...patch } : value));
        return <div className={styles.annotation} key={index}>
          <div className={styles.actions}>
            <Select aria-label={`细节 ${index + 1} 来源`} placeholder="选择同款照片" value={entry.sourceKey || undefined} disabled={busy}
              options={rows.filter((row) => canAnnotate(row.role)).map((row) => ({ value: row.key, label: row.name }))} onChange={(sourceKey) => update({ sourceKey, x: 0.5, y: 0.5 })} />
            <Input aria-label={`细节 ${index + 1} 标签`} placeholder="可见结构名称" value={entry.label} disabled={busy} maxLength={28} onChange={(event) => update({ label: event.currentTarget.value })} />
            <Button disabled={busy} onClick={() => setEvidence((current) => current.filter((_value, at) => at !== index))}>移除标注</Button>
          </div>
          {source ? <EvidencePoint url={source.url} entry={entry} disabled={busy} onChange={update} /> : null}
        </div>;
      })}
      <Button disabled={busy || evidence.length === 2 || !rows.some((row) => canAnnotate(row.role))} onClick={() => setEvidence((current) => [...current, { sourceKey: rows.find((row) => row.role === "DETAIL")?.key ?? "", label: "", x: 0.5, y: 0.5 }])}>添加细节标注</Button>
    </section>
    <section className={styles.panel}>
      <h2>系列要求</h2>
      <Input.TextArea aria-label="系列图提示词" value={instruction} maxLength={4000} showCount rows={5} disabled={busy} onChange={(event) => setInstruction(event.currentTarget.value)} placeholder="例如：保持同一件商品和同一成人模特，详情图用中性浅灰背景，杂志封面用侧光。" />
      <div className={styles.actions}>
        <Select aria-label="系列类目" value={family} disabled={busy} options={[{ value: "APPAREL", label: "服装与成人内衣" }, { value: "GENERAL", label: "通用商品" }]}
          onChange={(value) => { setFamily(value); setShotIds(defaultSeriesShotIds(value)); }} />
        <Checkbox checked={genericModel} disabled={busy} onChange={(event) => setGenericModel(event.target.checked)}>使用通用成人模特</Checkbox>
      </div>
      <h3>出图范围</h3>
      <p>可勾选增删，也可在提示词里明确要求只生成某几张。素材不足的镜头会列出补图原因。</p>
      <Checkbox.Group className={styles.choices} value={shotIds} disabled={busy} onChange={setShotIds} options={SERIES_SHOTS.filter((shot) => family === "APPAREL" || !shot.model || shot.id === "cover").map((shot) => ({ label: shot.label, value: shot.id }))} />
      <dl className={styles.summary}><dt>预计张数</dt><dd>最多 {shotIds.length} 张，每镜一张</dd><dt>费用</dt><dd>Provider 未提供报价。原图排版不调用生图模型。</dd></dl>
      {!modelsReady ? <Alert type="warning" showIcon title="请在项目配置中选择推理模型和生图模型" /> : null}
      {failure ? <Alert type="error" showIcon title={failure} /> : null}
      <div className={styles.actions}>
        <Button type="primary" loading={busy} disabled={!canSubmit} onClick={() => void doSubmit(true)}>生成系列图</Button>
        <Button disabled={busy || !canSubmit} onClick={() => void doSubmit(false)}>先查看分镜</Button>
      </div>
    </section>
  </div>;
}

function EvidencePoint({ url, entry, disabled, onChange }: { url: string; entry: { x: number; y: number }; disabled?: boolean; onChange: (point: { x: number; y: number }) => void }) {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const click = (event: MouseEvent<HTMLButtonElement>) => {
    if (!event.detail) return;
    const rect = event.currentTarget.getBoundingClientRect();
    onChange({ x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) });
  };
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const offset = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!offset) return;
    event.preventDefault();
    onChange({ x: clamp(entry.x + offset[0]! * 0.017), y: clamp(entry.y + offset[1]! * 0.017) });
  };
  return <button type="button" className={styles.point} aria-label="在照片中选择标注位置，可使用方向键移动" disabled={disabled} onClick={click} onKeyDown={move}>
    <img src={url} alt="用来核对标注位置的同款商品图" /><span style={{ left: `${entry.x * 100}%`, top: `${entry.y * 100}%` }} />
  </button>;
}

function SeriesBatch({ detail, plan, onBatch }: { detail: ProjectDetail; plan: Job; onBatch: (id: string) => void }) {
  const { message } = App.useApp();
  const generate = useCreateGenerationJobs(detail.id);
  const confirm = useConfirmStoryboard(detail.id);
  const cancel = useCancelJob(detail.id);
  const retry = useRetryJob(detail.id);
  const items = detail.items.filter((item) => item.series?.planJobId === plan.id);
  const outputs = detail.outputs.filter((output) => output.generationBatchId === plan.id);
  const jobs = detail.jobs.filter((job) => items.some((item) => item.id === job.storyboardItemId));
  const available = items.filter((item) => !item.series?.blocked);
  const draft = plan.status === "SUCCEEDED" && !jobs.length && available.length > 0;
  const submitDraft = async () => {
    try {
      if (items.some((item) => item.status === "DRAFT")) await confirm.mutateAsync({ version: items[0]!.storyboardVersion!, generationBatchId: plan.id });
      await generate.mutateAsync({ storyboardItemIds: available.map((item) => item.id), generationBatchId: plan.id });
    } catch (error) { void message.error(errorText(error)); }
  };
  const act = (operation: Promise<unknown>) => { void operation.catch((error) => message.error(errorText(error))); };
  return <>
    {activeJob(plan) ? <section className={styles.panel} aria-live="polite">
      <h2>后台规划分镜</h2><Progress percent={plan.progress} /><p>已保存本次输入，关闭页面后仍会继续处理。</p>
      <Button disabled={plan.cancelRequested} onClick={() => act(cancel.mutateAsync(plan.id))}>取消规划</Button>
    </section> : null}
    {plan.status === "FAILED" ? <Alert type="error" showIcon title="系列规划失败" description={jobErrorText(plan)} action={plan.retryable ? <Button onClick={() => act(retry.mutateAsync(plan.id).then((job) => onBatch(job.id)))}>重试规划</Button> : undefined} /> : null}
    {plan.status === "CANCELLED" && !items.length ? <Alert type="info" showIcon title="规划已取消" /> : null}
    {items.length ? <ResultsWorkspace key={plan.id} detail={{ ...detail, items, outputs, jobs }} seriesBatchId={plan.id}
      renderSeries={(selected, onSelectionChange) => <>
        <div className={styles.batchLine}><h2>系列分镜</h2><span>{outputs.length} 张成图 · {items.length} 个分镜</span>
          {draft ? <Button type="primary" loading={confirm.isPending || generate.isPending} onClick={() => void submitDraft()}>确认并生成 {available.length} 张</Button> : null}
        </div>
        <div className={styles.shots}>{items.map((item) => <SeriesCard key={item.id} detail={detail} item={item}
          job={jobs.find((entry) => entry.storyboardItemId === item.id)}
          outputs={outputs.filter((output) => output.storyboardItemId === item.id)} selected={selected} onSelectionChange={onSelectionChange} />)}</div>
      </>} /> : null}
  </>;
}

function SeriesCard({ detail, item, job, outputs, selected, onSelectionChange }: {
  detail: ProjectDetail; item: StoryboardItem; job: Job | undefined; outputs: Output[]; selected: string[]; onSelectionChange: (ids: string[]) => void;
}) {
  const shot = item.series!;
  const { message } = App.useApp();
  const patch = useUpdateStoryboardItem(detail.id);
  const generate = useCreateGenerationJobs(detail.id);
  const cancel = useCancelJob(detail.id);
  const [editing, setEditing] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [annotations, setAnnotations] = useState<SeriesEvidence[]>([]);
  const isGenerating = activeJob(job);
  const locked = job?.status === "FAILED" && job.retryable === false;
  const latest = outputs[0];
  const sourceAsset = detail.assets.find((asset) => asset.id === shot.sourceId);
  const startEdit = () => { setPrompt(item.promptInstruction); setAnnotations(shot.annotations); setEditing(true); };
  const save = async () => {
    try {
      if (shot.execution === "SOURCE" || prompt.trim() !== item.promptInstruction) {
        await patch.mutateAsync({ itemId: item.id, body: shot.execution === "SOURCE" ? { seriesAnnotations: annotations } : { promptInstruction: prompt.trim() } });
      }
      if (job || latest) await generate.mutateAsync({ storyboardItemIds: [item.id], revision: "retry", generationBatchId: shot.planJobId });
      setEditing(false);
    } catch (error) { void message.error(errorText(error)); }
  };
  const showOutput = (output: Output, historical = false) => <div key={output.id} className={styles.version}>
    {historical ? <Image src={outputPreviewUrl(output)} alt={`${item.displayName} 历史成图`} width={68} /> : null}
    <Checkbox checked={selected.includes(output.id)} onChange={(event) => onSelectionChange(event.target.checked ? [...selected, output.id] : selected.filter((id) => id !== output.id))}>选入导出</Checkbox>
    <Button size="small" onClick={() => void downloadOriginal(outputPreviewUrl(output), outputFileName(output, item.displayName)).catch((error) => message.error(errorText(error)))}>下载单张</Button>
    {historical && output.generationSnapshot?.compiledPrompt ? <details><summary>历史提示词</summary><pre>{output.generationSnapshot.compiledPrompt}</pre></details> : null}
  </div>;
  return <article className={styles.card}>
    <div className={styles.imageWell}>
      {latest ? <Image src={outputPreviewUrl(latest)} alt={item.displayName} /> : <span>{shot.blocked ? "待补素材" : isGenerating ? "正在出图" : job?.status === "FAILED" ? "出图失败" : job?.status === "CANCELLED" ? "已取消" : "等待生成"}</span>}
    </div>
    <div className={styles.cardBody}>
      <div className={styles.titleRow}><h3>{item.displayName}</h3><Tag>{shot.execution === "SOURCE" ? "原图像素" : "AI 示意"}</Tag></div>
      <p>{shot.intent} · {item.imageAspectRatio}</p>
      {shot.contentChannel ? <p>内容渠道候选</p> : null}
      {shot.blocked ? <p className={styles.status}>{shot.blocked}</p> : null}
      {job?.status === "FAILED" ? <p role="alert" className={styles.status}>{jobErrorText(job)}</p> : null}
      {isGenerating && job ? <div className={styles.actions}><Progress percent={job.progress} size="small" /><Button size="small" disabled={job.cancelRequested} onClick={() => void cancel.mutateAsync(job.id).catch((error) => message.error(errorText(error)))}>取消此镜</Button></div> : null}
      {latest ? showOutput(latest) : null}
      <Collapse size="small" items={[{ key: "evidence", label: "查看用图和提示词", children: <>
        <ol>{shot.inputs.map((input) => <li key={input.assetId}>{SERIES_SOURCE_LABELS[input.role]} · {detail.assets.find((asset) => asset.id === input.assetId)?.originalName ?? "素材已移除"}</li>)}</ol>
        {item.riskFlags.map((risk) => <p key={risk} className={styles.status}>{risk}</p>)}
        <pre>{item.compiledPrompt ?? item.promptInstruction}</pre>
        {latest?.generationSnapshot?.modelId ? <p>{latest.generationSnapshot.modelId} · {latest.generationSnapshot.size}</p> : null}
      </> }]} />
      {outputs.length > 1 ? <details><summary>历史成图（{outputs.length - 1}）</summary>{outputs.slice(1).map((output) => showOutput(output, true))}</details> : null}
      {!shot.blocked && !isGenerating && !locked && (shot.execution === "GENERATE" || shot.annotations.length > 0 || (job && !latest)) ? <Button size="small" onClick={startEdit}>{shot.execution === "SOURCE" && !shot.annotations.length ? "重试出图" : job || latest ? "编辑并重做此镜" : "编辑此镜"}</Button> : null}
    </div>
    {editing ? <Modal open title={item.displayName} onCancel={() => setEditing(false)} onOk={() => void save()} okText={job || latest ? "保存并重做此镜" : "保存"} confirmLoading={patch.isPending || generate.isPending}>
      {shot.execution === "GENERATE" ? <Input.TextArea rows={7} maxLength={4000} showCount value={prompt} aria-label="此镜提示词" onChange={(event) => setPrompt(event.currentTarget.value)} /> : null}
      {shot.execution === "SOURCE" && sourceAsset ? annotations.map((entry, index) => {
        const update = (change: Partial<SeriesEvidence>) => setAnnotations((current) => current.map((value, at) => at === index ? { ...value, ...change } : value));
        return <div key={index} className={styles.annotation}><Input aria-label={`标注 ${index + 1}`} value={entry.label} maxLength={28} onChange={(event) => update({ label: event.currentTarget.value })} />
          <EvidencePoint url={assetPreviewUrl(sourceAsset)} entry={entry} onChange={update} />
        </div>;
      }) : null}
    </Modal> : null}
  </article>;
}
