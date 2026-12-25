import { App, Button, Input, Select, Spin, Tag } from "antd";
import { BookOpen, Copy, Download, RefreshCw, Sparkles, WandSparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { isSeriesTruth, socialShotDefinition, type ReferenceSeriesInput, type SeriesSourceRole } from "@ecomgen/contracts";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { useCreatePlanningJob } from "../../api/hooks/usePlanning";
import { randomUuid } from "../../lib/randomUuid";
import { SocialReference } from "./SocialReference";
import { defaultOutline, imageBrief, parseCopy, projectRole, socialDefaults, socialShots, socialSources, uniqueTags, writingBrief, type CopyField, type SocialPreferences } from "./socialDraft";
import { useUpdateAssetRole, useUploadAsset } from "../../api/hooks/useAssets";
import { useCopywritingResult, useCreateCopywritingJob } from "../../api/hooks/useCopywriting";
import { useCreateGenerationJobs } from "../../api/hooks/useGeneration";
import { useCreateExportJob, useExport } from "../../api/hooks/useExport";
import { exportDownloadUrl } from "../../api/adapters/projectDetail";
import { useJobStatus } from "../../api/hooks/useJobs";
import { useProject } from "../../api/hooks/useProjects";
import { useConfirmStoryboard, useUpdateStoryboardItem } from "../../api/hooks/useStoryboard";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import styles from "./socialStudio.module.css";

type Role = SeriesSourceRole;
const labels: Record<Role, string> = { PRODUCT: "PRODUCT_TRUTH · 商品真值", FRONT: "同款正面证据", BACK: "同款背面证据", DETAIL: "DETAIL_EVIDENCE · 细节证据", TRY_ON: "已获授权的同款试穿", MODEL: "已获授权的成人模特身份", POSE: "MODEL_OR_POSE_REFERENCE · 姿态", STYLE: "STYLE_REFERENCE · 氛围", LAYOUT: "版式构图参考", COPY: "COPY_REFERENCE · 文案语气" };
const themeOptions = [{ value: "CHALK", label: "暖纸 Editorial" }, { value: "SLATE", label: "冷石 Swiss" }, { value: "BERRY", label: "莓粉 Editorial" }, { value: "MOSS", label: "鼠尾草 Swiss" }];
type Focus = CopyField | "all" | "instruction" | "page";
type WritingRequest = { kind: Focus; id: string; itemId?: string };

function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback; }
  catch { return fallback; }
}

function candidateText(content?: string) {
  if (!content) return;
  try {
    const value = JSON.parse(content) as { content?: string };
    return typeof value.content === "string" ? value.content : undefined;
  } catch { return; }
}

function AiWriteButton({ label, loading, disabled, onClick }: { disabled: boolean; label: string; loading: boolean; onClick: () => void }) {
  return <button type="button" className={styles.aiWriteButton} aria-label={label} disabled={loading || disabled} onClick={onClick}>
    <WandSparkles size={13} strokeWidth={1.8} aria-hidden />
    <span>{loading ? "生成中" : "AI 帮写"}</span>
  </button>;
}

/** 按项目隔离创作草稿，任务结果由项目查询恢复。 */
export function SocialStudio({ detail }: { detail: ProjectDetail }) {
  const navigate = useNavigate();
  const { notification } = App.useApp();
  const refresh = useProject(detail.id);
  const current = detail;
  const upload = useUploadAsset();
  const updateAssetRole = useUpdateAssetRole(detail.id);
  const copyStart = useCreateCopywritingJob(detail.id);
  const update = useUpdateStoryboardItem(detail.id);
  const generate = useCreateGenerationJobs(detail.id);
  const exportJob = useCreateExportJob(detail.id);
  const [exportId, setExportId] = useState<string>();
  const exportRecord = useExport(exportId);
  const [files, setFiles] = useState<File[]>([]);
  const [searchParams] = useSearchParams();
  const wardrobe = searchParams.get("case") === "wardrobe";
  const defaults = socialDefaults(detail, wardrobe);
  const key = (name: string) => `xiaohongshu-${name}:${detail.id}`;
  const [restored] = useState(() => Boolean(localStorage.getItem(key("copy")) || localStorage.getItem(key("instruction"))));
  const [notice, setNotice] = useState(() => searchParams.get("autofill") === "1");
  const [roles, setRoles] = useState(() => readLocal<Record<string, Role>>(key("roles"), {}));
  const [instruction, setInstruction] = useState(() => localStorage.getItem(key("instruction")) ?? defaults.instruction);
  const [prefs, setPrefs] = useState<SocialPreferences>(() => ({ ...defaults.prefs, ...readLocal(key("reference"), {}) }));
  const [outline, setOutline] = useState<string[]>(() => {
    const saved = readLocal<unknown>(key("outline"), null);
    return Array.isArray(saved) && saved.length >= 3 && saved.length <= 9 && saved.every(id => socialShots.includes(id)) ? saved : defaultOutline;
  });
  const [system, setSystem] = useState<"EDITORIAL" | "SWISS">(() => {
    const saved = localStorage.getItem(key("system"));
    return saved === "SWISS" || saved === "EDITORIAL" ? saved : wardrobe ? "SWISS" : "EDITORIAL";
  });
  const [theme, setTheme] = useState<"CHALK" | "SLATE" | "BERRY" | "MOSS">(() => {
    const saved = localStorage.getItem(key("theme"));
    return system === "SWISS" ? saved === "MOSS" ? "MOSS" : "SLATE" : saved === "BERRY" ? "BERRY" : "CHALK";
  });
  const [copy, setCopy] = useState(() => parseCopy(localStorage.getItem(key("copy"))) ?? defaults.copy);
  const [request, setRequest] = useState<WritingRequest | undefined>(() => readLocal(key("request"), undefined));
  const [pageEdits, setPageEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const planning = useCreatePlanningJob(detail.id);
  const confirm = useConfirmStoryboard(detail.id);
  const family = prefs.image === "GENERAL" ? "GENERAL" : "APPAREL";
  const pages = outline.length;
  const sources = socialSources(current.assets, roles);
  const productId = sources.find(source => isSeriesTruth(source.role))?.assetId;
  const canStart = Boolean(productId) && sources.length <= 6 && !updateAssetRole.isPending && !upload.isPending;
  const options = socialShots.flatMap(id => {
    const shot = socialShotDefinition(id, family);
    if (!shot) return [];
    const label = id === "full" && prefs.image === "MIRROR" ? "镜前全身" : id === "cover" ? "封面" : id === "selfie" ? "自然自拍" : id === "face-obscured" ? "手机遮脸" : shot.label;
    return [{ label, value: id }];
  });
  const nextShot = options.find(entry => !outline.includes(entry.value));
  const invalidOutline = new Set(outline).size !== pages || outline.some(id => !options.some(entry => entry.value === id));
  const planJob = current.jobs.find(job => job.type === "PLAN" && job.referenceSeries && Boolean((job.input?.referenceSeries as ReferenceSeriesInput | undefined)?.socialCard));
  const planJobId = planJob?.id;
  const snapshot = planJob?.input?.referenceSeries as ReferenceSeriesInput | undefined;
  const activeJob = planJob?.status === "QUEUED" || planJob?.status === "RUNNING";
  const cards = current.items.filter(item => item.series?.contentChannel && item.series.planJobId === planJobId)
    .sort((a,b) => (snapshot?.shotIds.indexOf(a.series!.shotId) ?? 0) - (snapshot?.shotIds.indexOf(b.series!.shotId) ?? 0));
  const batchCount = snapshot?.socialCard?.pageCount ?? pages;
  const outputByItem = useMemo(() => {
    const latest = new Map<string, (typeof current.outputs)[number]>();
    if (!planJobId) return latest;
    for (const output of current.outputs) if (output.generationSnapshot?.series?.planJobId === planJobId && !latest.has(output.storyboardItemId)) latest.set(output.storyboardItemId, output);
    return latest;
  }, [current.outputs, planJobId]);
  const assets = new Map(current.assets.map(asset => [asset.id, asset]));
  const writingJob = useJobStatus(request?.id);
  const response = useCopywritingResult(request?.id, writingJob.data?.status === "SUCCEEDED");
  const writingError = writingJob.isError || response.isError || ["FAILED", "CANCELLED"].includes(writingJob.data?.status ?? "");
  const writing = copyStart.isPending || Boolean(request && !writingError && !response.data);
  const draft = parseCopy(response.data?.content ?? null);
  const proposedText = candidateText(response.data?.content);
  const isActive = (itemId: string) => current.jobs.some(job => job.storyboardItemId === itemId && (job.status === "RUNNING" || job.status === "QUEUED"));
  const missing = cards.filter(item => {
    const task = current.jobs.find(job => job.storyboardItemId === item.id);
    return !item.series?.blocked && !outputByItem.has(item.id) && !isActive(item.id) && !(task?.status === "FAILED" && !task.retryable);
  });
  const tagsText = uniqueTags(copy.tags).map(tag => "#" + tag).join(" ");
  const hasDraft = cards.some(item => item.status === "DRAFT");

  useEffect(() => {
    if (searchParams.get("autofill") !== "1") return;
    const next = new URLSearchParams(searchParams);
    next.delete("autofill");
    navigate(`/projects/${detail.id}?${next.toString()}`, { replace: true });
  }, [detail.id, navigate, searchParams]);
  useEffect(() => {
    const values = { copy, outline, roles, reference: prefs, request };
    for (const [name, value] of Object.entries(values)) {
      const nameKey = `xiaohongshu-${name}:${detail.id}`;
      if (value === undefined) localStorage.removeItem(nameKey);
      else localStorage.setItem(nameKey, JSON.stringify(value));
    }
    localStorage.setItem(`xiaohongshu-instruction:${detail.id}`, instruction);
    localStorage.setItem(`xiaohongshu-system:${detail.id}`, system);
    localStorage.setItem(`xiaohongshu-theme:${detail.id}`, theme);
  }, [copy, outline, roles, prefs, request, instruction, system, theme, detail.id]);

  async function changeRole(assetId: string, role: Role) {
    try {
      const next = projectRole(role);
      if (assets.get(assetId)?.role !== next) await updateAssetRole.mutateAsync({ assetId, role: next });
      setRoles(previous => ({ ...previous, [assetId]: role }));
    } catch (error) { notification.error({ title: "保存素材用途失败", description: String(error) }); }
  }
  async function uploadFiles() {
    try {
      for (const file of files) {
        const product = !productId && files.indexOf(file) === 0;
        const asset = await upload.mutateAsync({ projectId: detail.id, file, kind: product ? "PRODUCT" : "REFERENCE" });
        setRoles(previous => ({ ...previous, [asset.id]: asset.role === "PRODUCT_TRUTH" ? "PRODUCT" : "STYLE" }));
      }
      setFiles([]);
    } catch (error) { notification.error({ title: "上传失败", description: error instanceof Error ? error.message : String(error) }); }
  }

  async function assist(kind: Focus, itemId?: string) {
    if (!canStart || writing) return;
    const card = cards.find(item => item.id === itemId);
    const visual = kind === "instruction" || kind === "page";
    const pagePlan = kind === "page" ? (current.jobs.find(job => job.id === card?.series?.planJobId)?.input?.referenceSeries as ReferenceSeriesInput | undefined) : undefined;
    const pageSources = pagePlan?.sources ?? sources;
    const writingPrefs = pagePlan?.socialCard ? {
      ...prefs,
      image: pagePlan.family === "GENERAL" ? "GENERAL" as const : pagePlan.socialCard.photoDirection ?? "APPAREL" as const,
      style: pagePlan.socialCard.coverStyle ?? "CLASSIC" as const,
      coverTitle: pagePlan.socialCard.coverTitle ?? "",
    } : prefs;
    const context = {
      all: "生成一套独立的发布文案草稿。",
      title: `只改写标题，当前标题「${copy.title}」`,
      body: `只改写正文，当前正文「${copy.body}」`,
      tags: `只生成 3–8 个标签，当前标签「${tagsText}」`,
      instruction: `只改写图文计划。当前大纲 ${outline.map(id => options.find(o => o.value === id)?.label).join("、")}。${instruction}`,
      page: `只改写「${card?.displayName}」的页面描述。${card ? pageEdits[card.id] ?? card.promptInstruction : ""}`,
    }[kind];
    const guide = visual ? imageBrief(writingPrefs, card?.series?.shotId) : writingBrief(prefs, kind);
    const userInstruction = [context, guide].join("\n");
    if (userInstruction.length > 4000) { notification.warning({ title: "帮写内容过长，请精简原稿后重试" }); return; }
    try {
      const job = await copyStart.mutateAsync({
        target: visual ? "PLANNING_INSTRUCTION" : "XIAOHONGSHU", regenerationKey: randomUuid(), socialSources: pageSources, userInstruction,
      });
      setRequest({ kind, id: job.id, itemId });
    } catch (error) { notification.error({ title: "文案任务提交失败", description: String(error) }); }
  }

  function accept(field: Focus) {
    if (field === "all" && draft) setCopy({ ...draft, tags: uniqueTags(draft.tags) });
    if (field === "title" && draft) setCopy({ ...copy, title: draft.title });
    if (field === "body" && draft) setCopy({ ...copy, body: draft.body });
    if (field === "tags" && draft) setCopy({ ...copy, tags: uniqueTags(draft.tags) });
    if (field === "instruction" && proposedText) setInstruction(proposedText);
    if (field === "page" && proposedText && request?.itemId) setPageEdits({ ...pageEdits, [request.itemId]: proposedText });
    if (field === request?.kind) setRequest(undefined);
  }

  async function run(autoGenerate: boolean) {
    if (!canStart || activeJob || invalidOutline) return;
    const referenceSeries: ReferenceSeriesInput = {
      sources, evidence: [], autoGenerate, genericModel: false, family, shotIds: outline,
      socialCard: {
        system, theme, pageCount: pages,
        photoDirection: prefs.image === "MIRROR" || prefs.image === "DAILY" ? prefs.image : undefined,
        coverStyle: prefs.style === "CLASSIC" ? undefined : prefs.style,
        coverTitle: prefs.style === "PHOTO" ? "" : prefs.coverTitle.trim(),
      },
    };
    const userInstruction = [instruction, imageBrief(prefs), `按选定的 ${pages} 页大纲逐页规划，使用 ${system} 版式。`].join("\n");
    if (userInstruction.length > 4000) { notification.warning({ title: "图文计划过长，请精简后再提交" }); return; }
    setBusy(true);
    try {
      await planning.mutateAsync({ userInstruction, referenceSeries });
      notification.success({ title: autoGenerate ? "已提交图文批次" : "已提交分镜规划，确认后再出图" });
      if (autoGenerate) await assist("all");
      await refresh.refetch();
    } catch (error) { notification.error({ title: "图文计划提交失败", description: String(error) }); }
    finally { setBusy(false); }
  }

  async function savePage(id: string) {
    const promptInstruction = pageEdits[id];
    if (promptInstruction === undefined) return;
    await update.mutateAsync({ itemId: id, body: { promptInstruction } });
    setPageEdits(previous => {
      if (previous[id] !== promptInstruction) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }

  async function generatePages(retryId?: string) {
    const selection = retryId ? cards.filter(item => item.id === retryId) : missing;
    const version = cards[0]?.storyboardVersion;
    if (!selection.length || !planJobId || !version || busy) return;
    setBusy(true);
    try {
      for (const item of selection) await savePage(item.id);
      if (hasDraft) await confirm.mutateAsync({ generationBatchId: planJobId, version });
      await generate.mutateAsync({ storyboardItemIds: selection.map(item => item.id), generationBatchId: planJobId, revision: retryId ? "retry" : undefined });
      notification.success({ title: retryId ? "已提交单页重做" : "已提交选定批次的缺页" });
    } catch (error) { notification.error({ title: "出图提交失败", description: String(error) }); }
    finally { void refresh.refetch(); setBusy(false); }
  }

  async function zip() {
    const outputIds = cards.map(item => outputByItem.get(item.id)?.id).filter((id): id is string => Boolean(id));
    if (!outputIds.length) return;
    try { const result = await exportJob.mutateAsync({ outputIds, filenamePrefix: "xiaohongshu" }); if (result.export?.id) setExportId(result.export.id); notification.success({ title: result.job ? "ZIP 导出已提交" : "导出状态未知", description: result.job ? "任务 " + result.job.id.slice(0, 8) + "，可在项目结果页下载" : "请检查项目结果页任务" }); }
    catch (error) { notification.error({ title: "ZIP 导出失败", description: error instanceof Error ? error.message : String(error) }); }
  }
  function copyText(value: string) { void navigator.clipboard.writeText(value).then(() => notification.success({ title: "已复制" })).catch(error => notification.error({ title: "复制失败", description: String(error) })); }
  const [textUrl, setTextUrl] = useState("");
  useEffect(() => {
    if (typeof URL.createObjectURL !== "function") { setTextUrl(""); return undefined; }
    const url = URL.createObjectURL(new Blob([copy.title + "\n\n" + copy.body + "\n\n" + tagsText], { type: "text/plain;charset=utf-8" }));
    setTextUrl(url);
    return () => { if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url); };
  }, [copy, tagsText]);
  const rolesOptions = Object.entries(labels).map(([value, label]) => ({ value, label }));
  const ai = (label: string, kind: Focus, id?: string) => <AiWriteButton label={label}
    loading={writing && request?.kind === kind && request.itemId === id} disabled={!canStart || writing || busy}
    onClick={() => void assist(kind, id)}/>;
  const suggestion = (kind: Focus, itemId?: string) => {
    if (!request || request.kind !== kind || request.itemId !== itemId) return null;
    const canUse = kind === "instruction" || kind === "page" ? Boolean(proposedText) : Boolean(draft);
    return <div className={styles.suggestion}>
      {writing ? <span><Spin size="small"/> AI 草稿生成中，原稿可继续编辑</span> : <>
        <div className={styles.heading}><strong>{writingError ? "帮写任务失败" : canUse ? "AI 候选 · 原稿已保留" : "无法解析草稿"}</strong>
          <Button size="small" onClick={() => setRequest(undefined)}>收起</Button></div>
        {canUse && <>
          {(kind === "title" || kind === "all") && <b>{draft?.title}</b>}
          {(kind === "body" || kind === "all") && <div>{draft?.body}</div>}
          {(kind === "tags" || kind === "all") && <div>{uniqueTags(draft?.tags ?? []).map(tag => "#" + tag).join(" ")}</div>}
          {proposedText && <div>{proposedText}</div>}
          <div className={styles.actions}>
            {kind === "all" && <><Button size="small" onClick={() => accept("title")}>只用标题</Button><Button size="small" onClick={() => accept("body")}>只用正文</Button><Button size="small" onClick={() => accept("tags")}>只用标签</Button></>}
            <Button type="primary" size="small" onClick={() => accept(kind)}>{kind === "all" ? "替换整份文案" : "采用候选"}</Button>
          </div>
        </>}
      </>}
    </div>;
  };
  return <main className={styles.page}>
    <header className={styles.header}><div><span className={styles.kicker}>ECOMGEN / REDNOTE STUDIO · {detail.name}</span><h1>小红书图文</h1><p>商品真值、逐页进度、素材来源和版本保留在当前项目中。</p>{notice ? <div className={styles.autoFillNotice} role="status"><strong>{restored ? "已恢复项目草稿" : "已自动帮您填写"}</strong><span>{restored ? "已保留上次编辑的页面和文案。" : "已预填 5 页大纲和文案草稿，请检查后再生成。"}</span><button type="button" onClick={() => setNotice(false)} aria-label="关闭自动填写提示">×</button></div> : null}</div><div className={styles.actions}><Button icon={<BookOpen size={15}/>} onClick={() => navigate("/help/xiaohongshu")}>小红书使用教程</Button><Button onClick={() => navigate("/library")}>小红书案例库</Button><Button onClick={() => navigate("/projects/" + detail.id + "?view=setup")}>返回工作台</Button></div></header>
    <section className={styles.panel}>
      <div className={styles.heading}><div><small>01 / INPUT</small><h2>上传商品图与标记素材用途</h2></div><Tag color="green">已选 {sources.length} / 6 张</Tag></div>
      <p>商品真值决定颜色、轮廓与可见结构。模特须为获授权的成人。姿态、画风、版式和文案截图仅供对应环节参考。</p>
      <div className={styles.upload}><input aria-label="上传商品和参考图片" type="file" accept="image/*" multiple onChange={event => setFiles(Array.from(event.target.files ?? []))}/>
        <Button onClick={() => void uploadFiles()} loading={upload.isPending} disabled={!files.length || sources.length + files.length > 6}>上传到项目</Button></div>
      {sources.length + files.length > 6 && <span role="alert">最多支持 6 张，请减少本次选择或先在项目中整理素材。</span>}
      <div className={styles.assets}>{sources.map(({ assetId, role }) => {
        const asset = assets.get(assetId)!;
        return <div className={styles.asset} key={asset.id}><img src={assetPreviewUrl(asset)} alt={asset.originalName ?? "项目素材"}/>
          <div><strong>{asset.originalName}</strong><small>{asset.width} × {asset.height}</small></div>
          <Select aria-label={"素材用途 " + asset.originalName} value={role} options={rolesOptions} disabled={updateAssetRole.isPending} onChange={value => void changeRole(assetId, value)}/>
        </div>;
      })}</div>
    </section>
    <SocialReference prefs={prefs} onChange={setPrefs} product={productId ? assets.get(productId) : undefined} page={outline.indexOf("cover") + 1} count={pages} copy={copy} onCopy={setCopy}/>
    <section className={styles.panel}>
      <div className={styles.heading}><div><small>03 / OUTLINE</small><h2>页数、风格与可编辑大纲</h2></div>
        <Button size="small" disabled={pages >= 9 || !nextShot} onClick={() => nextShot && setOutline([...outline, nextShot.value])}>增加页面</Button></div>
      <div className={styles.config}>
        <label>视觉系统<Select value={system} onChange={value => { setSystem(value); setTheme(value === "EDITORIAL" ? "CHALK" : "SLATE"); }} options={[{ value: "EDITORIAL", label: "Editorial Magazine" }, { value: "SWISS", label: "Swiss International" }]}/></label>
        <label>主题色<Select value={theme} onChange={setTheme} options={themeOptions.filter(option => (system === "EDITORIAL") === ["CHALK", "BERRY"].includes(option.value))}/></label>
      </div>
      <div className={styles.outline}>{outline.map((id,index) => {
        const number = index + 1;
        const move = (offset: number) => {
          const next = [...outline];
          next[index] = next[index + offset]!;
          next[index + offset] = id;
          setOutline(next);
        };
        return <div className={styles.outlineRow} key={index}>
          <span>{String(number).padStart(2,"0")}</span>
          <Select aria-label={`第 ${number} 页镜头`} value={id} options={options.map(option => ({ ...option, disabled: option.value !== id && outline.includes(option.value) }))}
            onChange={value => setOutline(outline.map((entry, i) => i === index ? value : entry))}/>
          <Button aria-label={`上移第 ${number} 页`} disabled={!index} onClick={() => move(-1)}>↑</Button>
          <Button aria-label={`下移第 ${number} 页`} disabled={number === pages} onClick={() => move(1)}>↓</Button>
          <Button danger disabled={pages <= 3} onClick={() => setOutline(outline.filter((_,i) => i !== index))}>删除</Button>
        </div>;
      })}</div>
      {invalidOutline && <span role="alert">大纲有重复镜头或与当前构图不兼容的镜头，请更换或删除相应页面。</span>}
      <div className={styles.aiField}><Input.TextArea aria-label="图文计划与大纲叙述" value={instruction} rows={3} onChange={event => setInstruction(event.target.value)}/>{ai("AI 帮写图文计划", "instruction")}</div>
      {suggestion("instruction")}
      <p>3:4 竖版 · 3–9 页。正面、背面和材质页需标记对应同款图。先看分镜只会调用规划模型，确认后再出图。</p>
      {!productId && <p>请先上传并标记同款商品真值图，即可规划和使用 AI 帮写。</p>}
      <div className={styles.actions}>
        <Button type="primary" loading={busy || activeJob} disabled={!canStart || invalidOutline} onClick={() => void run(false)}>先看分镜</Button>
        <Button icon={<Sparkles size={15}/>} disabled={!canStart || busy || activeJob || invalidOutline || writing} onClick={() => void run(true)}>一次授权 · 生成图文、图片与文案</Button>
      </div>
    </section>
    <section className={styles.panel}>
      <div className={styles.heading}><div><small>04 / COPY</small><h2>标题、正文与 Tag</h2></div>
        <Button icon={<RefreshCw size={14}/>} disabled={!canStart || busy || writing} onClick={() => void assist("all")}>重新生成文案</Button>
      </div>
      {suggestion("all")}
      <label>发布标题<div className={styles.aiField}><Input aria-label="发布标题" value={copy.title} maxLength={20} showCount onChange={event => setCopy({ ...copy, title: event.target.value })}/>{ai("AI 帮写标题", "title")}</div></label>
      {suggestion("title")}
      <label>正文<div className={styles.aiField}><Input.TextArea aria-label="发布正文" rows={5} value={copy.body} onChange={event => setCopy({ ...copy, body: event.target.value })}/>{ai("AI 帮写正文", "body")}</div></label>
      {suggestion("body")}
      <div className={styles.tagField}><div className={styles.tags}>{copy.tags.map((tag, index) => <Input aria-label={"Tag " + (index + 1)} key={index} value={tag} maxLength={30} allowClear
        suffix={<button type="button" aria-label={"移除标签 " + (index+1)} onClick={() => setCopy({ ...copy, tags: copy.tags.filter((_,i) => i !== index) })}>×</button>}
        onChange={event => setCopy({ ...copy, tags: copy.tags.map((item, i) => i === index ? event.target.value : item) })}/>)}
        <Button disabled={copy.tags.length >= 8} onClick={() => setCopy({ ...copy, tags: [...copy.tags, ""] })}>＋ 添加标签</Button>
      </div>{ai("AI 帮写 Tag", "tags")}</div>
      {suggestion("tags")}
      <div className={styles.actions}><Button size="small" icon={<Copy size={14}/>} onClick={() => copyText(copy.title)}>复制标题</Button><Button size="small" icon={<Copy size={14}/>} onClick={() => copyText(copy.body)}>复制正文</Button><Button size="small" icon={<Copy size={14}/>} onClick={() => copyText(tagsText)}>复制 Tag</Button><a href={textUrl} download="xiaohongshu-copy.txt"><Download size={14}/>文案文本</a></div>
    </section>
    <section className={styles.panel}>
      <div className={styles.heading}><div><small>05 / PAGE QUEUE</small><h2>逐页结果 · {outputByItem.size} / {batchCount}</h2></div>
        <Button icon={<Download size={15}/>} loading={exportJob.isPending} disabled={!outputByItem.size} onClick={() => void zip()}>导出 PNG ZIP</Button></div>
      {exportRecord.data?.status === "SUCCEEDED" && <a className={styles.zipLink} href={exportDownloadUrl(exportRecord.data)} download>下载已完成的套图 ZIP</a>}
      {activeJob && <p role="status">正在按大纲规划分镜…</p>}
      {planJob?.status === "FAILED" && <span role="alert">{String(planJob.error?.message ?? "分镜规划失败")}</span>}
      <p>修改上方参考和大纲会在下一批生效。单页重做沿用原批次的商品图、构图和封面设置。</p>
      {missing.length > 0 && <div className={styles.actions}><Button type="primary" disabled={busy || update.isPending || writing} onClick={() => void generatePages()}>{hasDraft ? "确认分镜并生成" : "仅生成缺页"} · {missing.length} 张</Button></div>}
      <div className={styles.grid}>{cards.map((item,index) => {
        const output = outputByItem.get(item.id);
        const task = current.jobs.find(job => job.storyboardItemId === item.id);
        const history = current.outputs.filter(candidate => candidate.storyboardItemId === item.id && candidate.generationSnapshot?.series?.planJobId === planJobId);
        const blocked = item.series?.blocked;
        const status = blocked ? "待补素材" : isActive(item.id) ? "生成中" : task?.status === "FAILED" ? "失败" : output ? "成功" : item.status === "DRAFT" ? "待确认" : "待生成";
        return <article className={styles.card} key={item.id}>
          <div className={styles.image}>{output ? <img src={outputPreviewUrl(output)} alt={item.displayName}/> : <div><b>{status}</b><span>{blocked ?? String(task?.error?.message ?? item.series?.intent ?? "")}</span></div>}<small>{String(index+1).padStart(2,"0")} / {batchCount}</small></div>
          <div className={styles.cardText}><div className={styles.heading}><h3>{item.displayName}</h3><Tag color={blocked ? "orange" : status === "失败" ? "red" : output ? "green" : "blue"}>{status}</Tag></div>
            <small>来源 {item.series?.inputs.map(source => (labels[source.role] ?? source.role) + " · " + (assets.get(source.assetId)?.originalName ?? "素材已删除")).join("；") || "无"}</small>
            {task?.status === "FAILED" && output && <span role="alert">{String(task.error?.message ?? "重做失败，仍展示上次结果")}</span>}
            <div className={styles.aiField}><Input.TextArea aria-label={item.displayName + " 页面描述"} value={pageEdits[item.id] ?? item.promptInstruction} autoSize={{ minRows: 3, maxRows: 6 }}
              disabled={busy || isActive(item.id)} onChange={event => setPageEdits({ ...pageEdits, [item.id]: event.target.value })}/>
              {!isActive(item.id) && ai("AI 帮写页面描述", "page", item.id)}</div>
            {suggestion("page", item.id)}
            <div className={styles.actions}>
              {pageEdits[item.id] !== undefined && <Button size="small" disabled={busy || update.isPending} onClick={() => void savePage(item.id).catch(error => notification.error({ title: "保存失败", description: String(error) }))}>保存描述</Button>}
              <Button size="small" icon={<RefreshCw size={13}/>} disabled={hasDraft || Boolean(blocked) || (task?.status === "FAILED" && !task.retryable) || isActive(item.id) || busy || update.isPending} onClick={() => void generatePages(item.id)}>单页重做</Button>
              {output && <a href={outputPreviewUrl(output)} download={"xiaohongshu-" + (index+1) + ".png"}><Download size={13}/>PNG</a>}
            </div>
            {history.length > 1 && <details><summary>历史版本 · {history.length - 1}</summary>{history.slice(1).map((version, i) => <a key={version.id} href={outputPreviewUrl(version)} download={`xiaohongshu-${index+1}-history-${i+1}.png`}><Download size={13}/>旧版本 {i+1}</a>)}</details>}
            <details><summary>最终提示词与素材输入</summary><pre>{item.compiledPrompt ?? item.promptInstruction}</pre></details>
          </div>
        </article>;
      })}</div>
    </section>
    <footer>EcomGen 案例演示。合成人像或商品视觉为 AI 示意，不是真实买家实拍。发布前请核对颜色、轮廓、领型、袖型、面料、图案、扣件、肩带、缝线和全部事实性文案。</footer>
  </main>;
}
