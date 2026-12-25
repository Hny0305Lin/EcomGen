import { App, Button, Input, Select, Spin, Tag } from "antd";
import { BookOpen, Copy, Download, RefreshCw, Sparkles, WandSparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { defaultSeriesShotIds } from "@ecomgen/contracts";
import type { ProjectDetail } from "../../api/adapters/projectDetail";
import { api } from "../../api/client";
import { useUpdateAssetRole, useUploadAsset } from "../../api/hooks/useAssets";
import { useCopywritingResult, useCreateCopywritingJob } from "../../api/hooks/useCopywriting";
import { useCreateGenerationJobs } from "../../api/hooks/useGeneration";
import { useCreateExportJob, useExport } from "../../api/hooks/useExport";
import { exportDownloadUrl } from "../../api/adapters/projectDetail";
import { useJobStatus } from "../../api/hooks/useJobs";
import { useProject } from "../../api/hooks/useProjects";
import { useUpdateStoryboardItem } from "../../api/hooks/useStoryboard";
import { assetPreviewUrl, outputPreviewUrl } from "../../lib/assetUrl";
import styles from "./socialStudio.module.css";

type Role = "PRODUCT" | "FRONT" | "BACK" | "DETAIL" | "TRY_ON" | "MODEL" | "POSE" | "STYLE" | "LAYOUT" | "COPY";
const labels: Record<Role, string> = { PRODUCT: "PRODUCT_TRUTH · 商品真值", FRONT: "同款正面证据", BACK: "同款背面证据", DETAIL: "DETAIL_EVIDENCE · 细节证据", TRY_ON: "已获授权的同款试穿", MODEL: "已获授权的成人模特身份", POSE: "MODEL_OR_POSE_REFERENCE · 姿态", STYLE: "STYLE_REFERENCE · 氛围", LAYOUT: "版式构图参考", COPY: "COPY_REFERENCE · 文案语气" };
const themeOptions = [{ value: "CHALK", label: "暖纸 Editorial" }, { value: "SLATE", label: "冷石 Swiss" }, { value: "BERRY", label: "莓粉 Editorial" }, { value: "MOSS", label: "鼠尾草 Swiss" }];
const initialCopy = { title: "浅色系秋冬穿搭｜镜前这样拍更利落", body: "用镜前全身构图记录搭配层次。\n手机遮脸，镜中保留头顶与鞋尖空间。\n柔和窗边自然光下，逐项核对商品图中能看清的结构。\nEcomGen 案例演示，请替换为本人商品图。", tags: ["浅色系穿搭", "秋冬穿搭", "镜前穿搭", "穿搭拍照"] };
type AssistField = { kind: "title" | "body" | "tags" | "instruction" | "page"; itemId?: string } | null;

function projectSocialDefaults(detail: ProjectDetail, caseMode: boolean) {
  const description = detail.productDescription?.trim() || "请以当前项目商品真值图为准，缺少证据的结构先标为待补素材。";
  const name = detail.name.trim() || "当前商品";
  const shortName = Array.from(name).slice(0, 10).join("");
  return {
    instruction: caseMode
      ? "浅色系秋冬镜前穿搭案例演示，素材为需要替换的商品图占位。每页只说一个搭配或构图要点。商品结构只依据本项目同款真值图。缺少真实衣物或模特素材时标为 AI 示意 / 需要替换为本人商品图，不虚构背面、面料、身材效果或买家实拍。"
      : `围绕「${name}」制作原创小红书图文。${description} 每页只表达一个要点，镜前、平铺与细节页均以商品真值图为准，不补写未经核实的结构、身材效果、功能或卖点。`,
    copy: {
      title: shortName.length >= 4 ? `${shortName}｜镜前这样拍更利落`.slice(0, 20) : initialCopy.title,
      body: `${description}\n\n建议使用镜前或平铺构图，先核对颜色、轮廓和能看清的结构。\n案例演示，请替换为本人商品图。`,
      tags: initialCopy.tags,
    },
  };
}

function AiWriteButton({ label, loading, onClick }: { label: string; loading: boolean; onClick: () => void }) {
  return <button type="button" className={styles.aiWriteButton} aria-label={label} disabled={loading} onClick={onClick}>
    <WandSparkles size={13} strokeWidth={1.8} aria-hidden />
    <span>{loading ? "生成中" : "AI 帮写"}</span>
  </button>;
}

export function SocialStudio({ detail }: { detail: ProjectDetail }) {
  const navigate = useNavigate();
  const { notification } = App.useApp();
  const refresh = useProject(detail.id);
  const current = refresh.data ?? detail;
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
  const query = searchParams;
  const caseMode = query.get("case") === "wardrobe";
  const autofillMode = query.get("autofill") === "1";
  const [autoFillNotice, setAutoFillNotice] = useState(autofillMode);
  const defaults = useMemo(() => projectSocialDefaults(detail, caseMode), [caseMode, detail]);
  const autoFilled = useRef(false);
  const [roles, setRoles] = useState<Record<string, Role>>(() => { try { const value = localStorage.getItem(`xiaohongshu-roles:${detail.id}`); return value ? JSON.parse(value) as Record<string, Role> : Object.fromEntries(detail.assets.map(asset => [asset.id, asset.role === "PRODUCT_TRUTH" ? "PRODUCT" : asset.role === "LAYOUT_REFERENCE" ? "LAYOUT" : "STYLE"])); } catch { return Object.fromEntries(detail.assets.map(asset => [asset.id, asset.role === "PRODUCT_TRUTH" ? "PRODUCT" : asset.role === "LAYOUT_REFERENCE" ? "LAYOUT" : "STYLE"])); } });
  const [instruction, setInstruction] = useState(() => localStorage.getItem(`xiaohongshu-instruction:${detail.id}`) ?? defaults.instruction);
  const defaultOutline = ["cover", "full", "half", "phone", "lifestyle"];
  const [outline, setOutline] = useState<string[]>(() => {
    try { const saved = localStorage.getItem(`xiaohongshu-outline:${detail.id}`); if (saved) { const parsed = JSON.parse(saved) as unknown; if (Array.isArray(parsed) && parsed.length >= 3 && parsed.length <= 9 && parsed.every(value => typeof value === "string")) return parsed as string[]; } } catch { /* Use this case's initial outline. */ }
    return caseMode ? ["cover", "full", "half", "phone", "lifestyle"] : defaultOutline;
  });
  const pages = outline.length;
  const [system, setSystem] = useState<"EDITORIAL" | "SWISS">(() => localStorage.getItem(`xiaohongshu-system:${detail.id}`) === "SWISS" ? "SWISS" : caseMode ? "SWISS" : "EDITORIAL");
  const [theme, setTheme] = useState<"CHALK" | "SLATE" | "BERRY" | "MOSS">(() => { const value = localStorage.getItem(`xiaohongshu-theme:${detail.id}`); return value === "SLATE" || value === "BERRY" || value === "MOSS" ? value : caseMode ? "SLATE" : "CHALK"; });
  const [copyValue, setCopyValue] = useState(() => { try { const value = localStorage.getItem(`xiaohongshu-copy:${detail.id}`); return value ? JSON.parse(value) as typeof initialCopy : defaults.copy; } catch { return defaults.copy; } });
  const [copyEdited, setCopyEdited] = useState(() => Boolean(localStorage.getItem(`xiaohongshu-copy:${detail.id}`)));
  const setCopy = (value: typeof initialCopy) => { setCopyEdited(true); setCopyValue(value); };
  const [assistField, setAssistField] = useState<AssistField>(null);
  const copy = copyValue;
  useEffect(() => { localStorage.setItem(`xiaohongshu-copy:${detail.id}`, JSON.stringify(copy)); }, [copy, detail.id]);
  useEffect(() => { localStorage.setItem(`xiaohongshu-outline:${detail.id}`, JSON.stringify(outline)); }, [outline, detail.id]);
  useEffect(() => { localStorage.setItem(`xiaohongshu-instruction:${detail.id}`, instruction); }, [instruction, detail.id]);
  useEffect(() => { localStorage.setItem(`xiaohongshu-system:${detail.id}`, system); }, [system, detail.id]);
  useEffect(() => { localStorage.setItem(`xiaohongshu-theme:${detail.id}`, theme); }, [theme, detail.id]);
  const [copyJobId, setCopyJobId] = useState<string>();
  const [assistJobId, setAssistJobId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const copyJob = current.jobs.find(job => job.id === copyJobId) ?? current.jobs.find(job => job.type === "COPYWRITE" && job.input?.target === "XIAOHONGSHU");
  const copyStatus = useJobStatus(copyJobId);
  const assistStatus = useJobStatus(assistJobId);
  useEffect(() => { if (!copyJobId && copyJob) setCopyJobId(copyJob.id); }, [copyJobId, copyJob?.id]);
  const copyResult = useCopywritingResult(copyJobId, copyJob?.status === "SUCCEEDED" || copyStatus.data?.status === "SUCCEEDED");
  const assistResult = useCopywritingResult(assistJobId, assistStatus.data?.status === "SUCCEEDED");
  const planJobId = current.jobs.find(job => job.type === "PLAN" && job.referenceSeries && Boolean((job.input?.referenceSeries as { socialCard?: unknown } | undefined)?.socialCard))?.id;
  const cards = current.items.filter(item => item.series?.contentChannel && item.series.planJobId === planJobId);
  const outputByItem = useMemo(() => {
    const latest = new Map<string, (typeof current.outputs)[number]>();
    for (const output of current.outputs) if (output.generationSnapshot?.series?.planJobId === planJobId && !latest.has(output.storyboardItemId)) latest.set(output.storyboardItemId, output);
    return latest;
  }, [current.outputs, planJobId]);
  const assets = new Map(current.assets.map(asset => [asset.id, asset]));
  const activeJob = current.jobs.find(job => job.id === planJobId && (job.status === "QUEUED" || job.status === "RUNNING"));
  useEffect(() => { if (!copyEdited && copyResult.data?.content) { try { const value = JSON.parse(copyResult.data.content) as typeof initialCopy; if (value.title && value.body && value.tags) { setCopyValue(value); localStorage.setItem(`xiaohongshu-copy:${detail.id}`, JSON.stringify(value)); } } catch { /* Keep editable local text on an older plain-text result. */ } } }, [copyResult.data, copyEdited, detail.id]);
  useEffect(() => { if ((system === "EDITORIAL" && (theme === "SLATE" || theme === "MOSS")) || (system === "SWISS" && (theme === "CHALK" || theme === "BERRY"))) setTheme(system === "EDITORIAL" ? "CHALK" : "SLATE"); }, [system, theme]);
  useEffect(() => {
    if (!assistResult.data?.content || !assistField) return;
    try {
      const parsed = JSON.parse(assistResult.data.content) as { title?: string; body?: string; tags?: string[]; content?: string };
      if (assistField.kind === "title" && parsed.title) setCopy({ ...copy, title: parsed.title });
      if (assistField.kind === "body" && parsed.body) setCopy({ ...copy, body: parsed.body });
      if (assistField.kind === "tags" && Array.isArray(parsed.tags)) setCopy({ ...copy, tags: parsed.tags });
      if (assistField.kind === "instruction" && parsed.content) setInstruction(parsed.content);
      if (assistField.kind === "page" && parsed.content && assistField.itemId) void update.mutateAsync({ itemId: assistField.itemId, body: { promptInstruction: parsed.content } });
    } catch {
      notification.error({ title: "AI 帮写结果无法解析", description: "请保留当前内容并稍后重试。" });
    } finally {
      setAssistField(null);
    }
  }, [assistField, assistResult.data, copy, notification, update]);
  useEffect(() => {
    if (!autofillMode || autoFilled.current) return;
    autoFilled.current = true;
    setInstruction(defaults.instruction);
    setOutline(["cover", "full", "half", "phone", "lifestyle"]);
    setSystem(caseMode ? "SWISS" : "EDITORIAL");
    setTheme(caseMode ? "SLATE" : "CHALK");
    setCopyEdited(false);
    setCopyValue(defaults.copy);
    setAutoFillNotice(true);
    localStorage.setItem(`xiaohongshu-instruction:${detail.id}`, defaults.instruction);
    localStorage.setItem(`xiaohongshu-outline:${detail.id}`, JSON.stringify(["cover", "full", "half", "phone", "lifestyle"]));
    localStorage.setItem(`xiaohongshu-copy:${detail.id}`, JSON.stringify(defaults.copy));
    notification.success({ title: "已自动帮您填写", description: "已按当前项目预填主题、5 页大纲和文案草稿，请检查后再生成。" });
    const next = new URLSearchParams(searchParams);
    next.delete("autofill");
    navigate(`/projects/${detail.id}?${next.toString()}`, { replace: true });
  }, [autofillMode, autoFilled, caseMode, defaults, detail.id, navigate, notification]);

  async function uploadFiles() {
    try {
      for (const file of files.slice(0, Math.max(0, 6 - current.assets.length))) {
        const product = !current.assets.some(asset => asset.role === "PRODUCT_TRUTH") && files.indexOf(file) === 0;
        const asset = await upload.mutateAsync({ projectId: detail.id, file, kind: product ? "PRODUCT" : "REFERENCE" });
        setRoles(previous => ({ ...previous, [asset.id]: product ? "PRODUCT" : "STYLE" }));
      }
      setFiles([]);
    } catch (error) { notification.error({ title: "上传失败", description: error instanceof Error ? error.message : String(error) }); }
  }
  async function run() {
    if (!current.assets.some(asset => asset.role === "PRODUCT_TRUTH")) { notification.warning({ title: "请先上传并标记同款商品真值图" }); return; }
    setBusy(true);
    try {
      const sources = current.assets.filter(asset => asset.mimeType.startsWith("image/")).map(asset => ({ assetId: asset.id, role: roles[asset.id] ?? (asset.role === "PRODUCT_TRUTH" ? "PRODUCT" : asset.role === "LAYOUT_REFERENCE" ? "LAYOUT" : "STYLE") }));
      const referenceSeries = { sources, evidence: [], autoGenerate: true, genericModel: false, family: "APPAREL" as const, shotIds: outline.length ? outline : defaultSeriesShotIds("APPAREL"), socialCard: { system, theme, pageCount: pages } };
      const response = await api.POST("/projects/{projectId}/planning-jobs", { params: { path: { projectId: detail.id } }, headers: { "Idempotency-Key": crypto.randomUUID() }, body: { userInstruction: "EcomGen Xiaohongshu " + instruction + " 使用" + system + "版式。", referenceSeries } });
      if (!response.response.ok) throw new Error(response.error ? JSON.stringify(response.error) : "小红书图文计划提交失败");
      const copyJob = await copyStart.mutateAsync({ target: "XIAOHONGSHU", regenerationKey: crypto.randomUUID() });
      setCopyJobId(copyJob.id);
      await refresh.refetch();
      notification.success({ title: "图文批次已提交", description: "已开始大纲、文案和逐页图像任务" });
    } catch (error) { notification.error({ title: "图文提交失败", description: error instanceof Error ? error.message : String(error) }); }
    finally { setBusy(false); }
  }
  async function redo(itemId: string, promptInstruction: string) {
    const item = cards.find(card => card.id === itemId);
    if (!item?.series) return;
    try { const saved = await update.mutateAsync({ itemId, body: { promptInstruction } }); await generate.mutateAsync({ storyboardItemIds: [itemId], generationBatchId: item.series.planJobId, revision: "retry" }); void refresh.refetch(); return saved; }
    catch (error) { notification.error({ title: "单页重做失败", description: error instanceof Error ? error.message : String(error) }); }
  }
  async function assist(field: Exclude<AssistField, null>) {
    setAssistField(field);
    try {
      const target = field.kind === "title" || field.kind === "body" || field.kind === "tags" ? "XIAOHONGSHU" : "PLANNING_INSTRUCTION";
      const context = field.kind === "title"
        ? `只改写标题，当前标题：${copy.title}`
        : field.kind === "body"
          ? `只改写正文，当前正文：${copy.body}`
          : field.kind === "tags"
            ? `只生成 3-8 个标签，当前标签：${copy.tags.join("、")}`
            : field.kind === "instruction"
              ? `只改写整套图文计划说明，当前说明：${instruction}`
              : `只改写页面描述，页面：${cards.find(item => item.id === field.itemId)?.displayName ?? "当前页面"}`;
      const job = await copyStart.mutateAsync({ target, regenerationKey: crypto.randomUUID(), userInstruction: context });
      setAssistJobId(job.id);
    } catch (error) {
      setAssistField(null);
      notification.error({ title: "AI 帮写提交失败", description: error instanceof Error ? error.message : String(error) });
    }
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
    const url = URL.createObjectURL(new Blob([copy.title + "\n\n" + copy.body + "\n\n" + copy.tags.map(tag => "#" + tag.replace(/^#/, "")).join(" ")], { type: "text/plain;charset=utf-8" }));
    setTextUrl(url);
    return () => { if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url); };
  }, [copy]);
  const rolesOptions = Object.entries(labels).map(([value, label]) => ({ value, label }));
  useEffect(() => { localStorage.setItem(`xiaohongshu-roles:${detail.id}`, JSON.stringify(roles)); }, [detail.id, roles]);

  return <main className={styles.page}>
    <header className={styles.header}><div><span className={styles.kicker}>ECOMGEN / REDNOTE STUDIO · {detail.name}</span><h1>小红书图文</h1><p>商品真值、逐页进度、素材来源和版本保留在当前项目中。</p>{autoFillNotice ? <div className={styles.autoFillNotice} role="status"><strong>已自动帮您填写</strong><span>已按当前项目预填主题、5 页大纲和文案草稿，请检查后再生成。</span><button type="button" onClick={() => setAutoFillNotice(false)} aria-label="关闭自动填写提示">×</button></div> : null}</div><div className={styles.actions}><Button icon={<BookOpen size={15}/>} onClick={() => navigate("/help/xiaohongshu")}>小红书使用教程</Button><Button onClick={() => navigate("/library")}>小红书案例库</Button><Button onClick={() => navigate("/projects/" + detail.id + "?view=setup")}>返回工作台</Button></div></header>
    <section className={styles.panel}><div className={styles.heading}><div><small>01 / INPUT</small><h2>上传商品图与标记素材用途</h2></div><Tag color="green">商品真值优先 · 最多 6 张</Tag></div><p>PRODUCT_TRUTH 决定颜色、轮廓与可见结构。POSE、STYLE、LAYOUT、COPY 只提供各自用途，不作为商品事实。</p><div className={styles.upload}><input aria-label="上传商品和参考图片" type="file" accept="image/*" multiple onChange={event => setFiles(Array.from(event.target.files ?? []))}/><Button onClick={() => void uploadFiles()} loading={upload.isPending} disabled={!files.length}>上传到项目</Button></div><div className={styles.assets}>{current.assets.map(asset => <div className={styles.asset} key={asset.id}><img src={assetPreviewUrl(asset)} alt={asset.originalName ?? "项目素材"}/><div><strong>{asset.originalName}</strong><small>{asset.width} × {asset.height}</small></div><Select aria-label={"素材用途 " + asset.originalName} value={roles[asset.id] ?? (asset.role === "PRODUCT_TRUTH" ? "PRODUCT" : asset.role === "LAYOUT_REFERENCE" ? "LAYOUT" : "STYLE")} options={rolesOptions} onChange={value => { const role = value as Role; setRoles(previous => ({ ...previous, [asset.id]: role })); const assetRole = ["PRODUCT", "FRONT", "BACK", "DETAIL"].includes(role) ? "PRODUCT_TRUTH" : role === "LAYOUT" ? "LAYOUT_REFERENCE" : "STYLE_REFERENCE"; void updateAssetRole.mutateAsync({ assetId: asset.id, role: assetRole }).catch(error => notification.error({ title: "保存素材用途失败", description: String(error) })); }}/></div>)}</div></section>
    <section className={styles.panel}><div className={styles.heading}><div><small>02 / TEMPLATE</small><h2>页数、风格与可编辑大纲</h2></div><Button size="small" disabled={outline.length >= 9} onClick={() => setOutline(current => [...current, "lifestyle"])}>增加页面</Button></div><div className={styles.config}><label>视觉系统<Select value={system} onChange={setSystem} options={[{ value: "EDITORIAL", label: "Editorial Magazine" }, { value: "SWISS", label: "Swiss International" }]}/></label><label>受限预设主题<Select value={theme} onChange={setTheme} options={themeOptions}/></label></div><div className={styles.outline}>{outline.map((id,index)=><div className={styles.outlineRow} key={index}><span>{String(index+1).padStart(2,"0")}</span><Select value={id} options={[{value:"full",label:"镜前全身"},{value:"phone",label:"镜前构图"},{value:"half",label:"等身上身"},{value:"cover",label:"封面"},{value:"lifestyle",label:"搭配场景"},{value:"front",label:"正面主图"},{value:"back",label:"背面证据页"},{value:"macro",label:"材质细节页"},{value:"detail-1",label:"局部细节页"}]} onChange={value=>setOutline(current=>current.map((entry,i)=>i===index?value:entry))}/><Button disabled={index===0} onClick={()=>setOutline(current=>{const next=[...current];[next[index-1],next[index]]=[next[index]!,next[index-1]!];return next})}>↑</Button><Button disabled={index===outline.length-1} onClick={()=>setOutline(current=>{const next=[...current];[next[index],next[index+1]]=[next[index+1]!,next[index]!];return next})}>↓</Button><Button danger disabled={outline.length<=3} onClick={()=>setOutline(current=>current.filter((_,i)=>i!==index))}>删除</Button></div>)}</div><div className={styles.aiField}><Input.TextArea aria-label="图文计划与大纲叙述" value={instruction} rows={3} onChange={event => setInstruction(event.target.value)}/><AiWriteButton label="AI 帮写图文计划" loading={assistField?.kind === "instruction"} onClick={() => void assist({ kind: "instruction" })}/></div><p>默认五页，可调整为 3–9 页，逐页调整页面类型与顺序。背面和细节页缺少素材时会显示待补素材。所有页面采用 3:4 竖版。</p><Button type="primary" icon={<Sparkles size={15}/>} loading={busy || activeJob?.status === "RUNNING"} disabled={!current.assets.some(asset => asset.role === "PRODUCT_TRUTH")} onClick={() => void run()}>一次授权 · 生成图文、图片与文案</Button></section>
    <section className={styles.panel}><div className={styles.heading}><div><small>03 / COPY</small><h2>标题、正文与 Tag</h2></div><Button icon={<RefreshCw size={14}/>} loading={copyStart.isPending} onClick={async () => { try { const job = await copyStart.mutateAsync({ target: "XIAOHONGSHU", regenerationKey: crypto.randomUUID() }); setCopyJobId(job.id); } catch (error) { notification.error({ title: "文案任务失败", description: String(error) }); } }}>重新生成文案</Button></div>{copyJob?.status === "QUEUED" || copyJob?.status === "RUNNING" || copyStatus.data?.status === "QUEUED" || copyStatus.data?.status === "RUNNING" ? <Spin/> : null}<label>标题<div className={styles.aiField}><Input value={copy.title} maxLength={20} showCount onChange={event => setCopy({ ...copy, title: event.target.value })}/><AiWriteButton label="AI 帮写标题" loading={assistField?.kind === "title"} onClick={() => void assist({ kind: "title" })}/></div></label><label>正文<div className={styles.aiField}><Input.TextArea rows={5} value={copy.body} onChange={event => setCopy({ ...copy, body: event.target.value })}/><AiWriteButton label="AI 帮写正文" loading={assistField?.kind === "body"} onClick={() => void assist({ kind: "body" })}/></div></label><div className={styles.tagField}><div className={styles.tags}>{copy.tags.map((tag, index) => <Input aria-label={"Tag " + (index + 1)} key={index} value={tag} onChange={event => setCopy({ ...copy, tags: copy.tags.map((item, i) => i === index ? event.target.value : item) })}/>)}</div><AiWriteButton label="AI 帮写 Tag" loading={assistField?.kind === "tags"} onClick={() => void assist({ kind: "tags" })}/></div><div className={styles.actions}><Button size="small" icon={<Copy size={14}/>} onClick={() => copyText(copy.title)}>复制标题</Button><Button size="small" icon={<Copy size={14}/>} onClick={() => copyText(copy.body)}>复制正文</Button><Button size="small" icon={<Copy size={14}/>} onClick={() => copyText(copy.tags.map(tag => "#" + tag.replace(/^#/, "")).join(" "))}>复制 Tag</Button><a href={textUrl} download="xiaohongshu-copy.txt"><Download size={14}/>文案文本</a></div></section>
    <section className={styles.panel}><div className={styles.heading}><div><small>04 / PAGE QUEUE</small><h2>逐页结果 · {cards.length} / {pages}</h2></div><Button icon={<Download size={15}/>} loading={exportJob.isPending} disabled={!cards.some(item => outputByItem.has(item.id))} onClick={() => void zip()}>导出 PNG ZIP</Button></div>{exportRecord.data?.status === "SUCCEEDED" && <a className={styles.zipLink} href={exportDownloadUrl(exportRecord.data)} download>下载已完成的套图 ZIP</a>}<p>大纲来自当前批次。状态、失败原因、生成输入和历史输出由项目任务记录恢复。</p><div className={styles.grid}>{cards.map((item, index) => { const output = outputByItem.get(item.id); const task = current.jobs.find(job => job.storyboardItemId === item.id); const history = current.outputs.filter(candidate => candidate.storyboardItemId === item.id && candidate.generationSnapshot?.series?.planJobId === planJobId); return <article className={styles.card} key={item.id}><div className={styles.image}>{output ? <img src={outputPreviewUrl(output)} alt={item.displayName}/> : <div><b>{item.series?.blocked ? "待补素材" : task?.status ?? "等待生成"}</b><span>{item.series?.blocked ?? (task?.error as { message?: string } | null)?.message ?? "图片任务进入队列"}</span></div>}<small>{String(index + 1).padStart(2, "0")} / {pages}</small></div><div className={styles.cardText}><div className={styles.heading}><h3>{item.displayName}</h3><Tag color={item.series?.blocked ? "orange" : output ? "green" : task?.status === "FAILED" ? "red" : "blue"}>{item.series?.blocked ? "待补素材" : output ? "成功" : task?.status ?? "占位"}</Tag></div><small>来源 {item.series?.inputs.map(source => (labels[source.role as Role] ?? source.role) + " · " + (assets.get(source.assetId)?.originalName ?? "素材已删除")).join("；") ?? "无"}</small><div className={styles.aiField}><Input.TextArea aria-label={item.displayName + " 页面描述"} defaultValue={item.promptInstruction} autoSize={{ minRows: 2, maxRows: 4 }} onBlur={event => { if (event.target.value !== item.promptInstruction) void update.mutateAsync({ itemId: item.id, body: { promptInstruction: event.target.value } }); }}/><AiWriteButton label="AI 帮写页面描述" loading={assistField?.kind === "page" && assistField.itemId === item.id} onClick={() => void assist({ kind: "page", itemId: item.id })}/></div><div className={styles.actions}><Button size="small" icon={<RefreshCw size={13}/>} loading={generate.isPending} disabled={Boolean(item.series?.blocked)} onClick={event => { const input = event.currentTarget.closest("article")?.querySelector("textarea"); void redo(item.id, input?.value ?? item.promptInstruction); }}>单页重做</Button>{output ? <a href={outputPreviewUrl(output)} download={"xiaohongshu-" + (index + 1) + ".png"}><Download size={13}/>PNG</a> : null}</div>{history.length > 1 ? <details><summary>历史版本 · {history.length - 1}</summary>{history.slice(1).map((version, versionIndex) => <a key={version.id} href={outputPreviewUrl(version)} download={`xiaohongshu-${index + 1}-history-${versionIndex + 1}.png`}><Download size={13}/>旧版本 {versionIndex + 1}</a>)}</details> : null}<details><summary>最终提示词与素材输入</summary><pre>{item.compiledPrompt ?? item.promptInstruction}</pre></details></div></article>; })}</div></section>
    <footer>EcomGen 案例演示。合成人像或商品视觉为 AI 示意，不是真实买家实拍。发布前请核对颜色、轮廓、领型、袖型、面料、图案、扣件、肩带、缝线和全部事实性文案。</footer>
  </main>;
}
