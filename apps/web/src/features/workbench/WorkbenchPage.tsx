import { Button, Result, Skeleton, Tooltip } from "antd";
import { Aperture, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";

import { useJob } from "../../api/hooks/useJobs";
import { useProjectEvents } from "../../api/hooks/useProjectEvents";
import { useProject } from "../../api/hooks/useProjects";
import { AppTopbar } from "../../components/AppTopbar";
import { StageBar } from "../../components/StageBar";
import { completedViews, deriveView, parseView, type WorkbenchView } from "../../lib/stages";
import { errorText } from "../../lib/errorText";
import { loadFixedShotIds } from "../../lib/fixedShotSelection";
import { loadSidebarCollapsed, saveSidebarCollapsed } from "../../lib/panelState";
import { latestPlanJob } from "../../lib/planJob";
import { ResultsWorkspace } from "./ResultsWorkspace";
import { SocialStudio } from "./SocialStudio";
import type { Job, ProjectDetail } from "../../api/adapters/projectDetail";
import { SkuBatchPanel } from "./SkuBatchPanel";
import { AssetsStage } from "./AssetsStage";
import { SetupPanel } from "./SetupPanel";
import { StoryboardStage } from "./StoryboardStage";
import styles from "./workbench.module.css";

export function WorkbenchPage() {
  const { projectId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [displayRatio,setDisplayRatio] = useState<ProjectDetail["imageAspectRatio"]>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const location = useLocation();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => !location.state?.fromSuite && loadSidebarCollapsed());
  const [selectedFixedShotIds, setSelectedFixedShotIds] = useState<string[]>(() => projectId ? loadFixedShotIds(projectId) : []);
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    saveSidebarCollapsed(next);
    setSidebarCollapsed(next);
  };
  const sidebarToggleLabel = sidebarCollapsed ? "展开配置面板" : "收起配置面板";
  const project = useProject(projectId);
  useProjectEvents(projectId);
  useEffect(() => {
    if (project.data) setDisplayRatio(project.data.imageAspectRatio);
  }, [project.data?.id, project.data?.imageAspectRatio]);
  useEffect(() => {
    setSelectedFixedShotIds(projectId ? loadFixedShotIds(projectId) : []);
  }, [projectId]);
  const regular = useMemo(() => project.data && ({
    ...project.data,
    assets: project.data.assets.filter((asset) => asset.purpose !== "SKU"),
    outputs: project.data.outputs.filter((output) => !output.generationSnapshot?.skuBatchId),
    jobs: project.data.jobs.filter((job) => !job.skuBatchId),
  }), [project.data]);
  // 在工作台跟踪本次提交，收起配置面板后仍能收到完成状态。历史任务只用于显示进度。
  const [submittedPlan, setSubmittedPlan] = useState<{ projectId: string; job: Job }>();
  const pendingPlan = submittedPlan?.projectId === projectId ? submittedPlan?.job : undefined;
  const trackedPlan = pendingPlan ?? (regular && latestPlanJob(regular.jobs));
  const planJob = useJob(projectId ?? "", trackedPlan?.id).data ?? trackedPlan;
  const derived = regular ? deriveView(regular) : "setup";
  const view = parseView(searchParams.get("view") ?? searchParams.get("stage"), derived);
  const done = useMemo(
    () => (regular ? completedViews(regular) : new Set<WorkbenchView>()),
    [regular],
  );

  const setView = useCallback((next: WorkbenchView) => {
    if (!projectId) return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("view", next);
    nextParams.delete("stage");
    nextParams.delete("sku");
    nextParams.delete("item");
    nextParams.delete("batch");
    nextParams.delete("output");
    nextParams.delete("xiaohongshu");
    nextParams.delete("autofill");
    nextParams.delete("case");
    void navigate(`/projects/${projectId}?${nextParams.toString()}`, { replace: true });
  }, [navigate, projectId, searchParams]);

  useEffect(() => {
    if (!pendingPlan || planJob?.id !== pendingPlan.id || planJob.status !== "SUCCEEDED") return;
    setSubmittedPlan(undefined);
    setView("storyboard");
  }, [pendingPlan, planJob, setView]);

  if (project.isPending) {
    return (
      <div className={styles.page}>
        <div className={styles.missing}>
          <Skeleton active paragraph={{ rows: 6 }} />
        </div>
      </div>
    );
  }

  if (project.isError || !project.data) {
    return (
      <Result
        status="error"
        title="项目加载失败"
        subTitle={errorText(project.error)}
        extra={
          <Link to="/">
            <Button>返回项目画廊</Button>
          </Link>
        }
      />
    );
  }

  const detail = regular!;
  const sku = view === "setup" ? searchParams.get("sku") : null;
  const openSku = (id: string) => void navigate("/projects/" + detail.id + "?view=setup&sku=" + encodeURIComponent(id), { replace: true });

  return (
    <div className={styles.page}>
      <AppTopbar
        current="workbench"
        brand={
          <Link to="/" className={styles.brandLink}>
            <Aperture size={20} strokeWidth={1.75} aria-hidden />
            <span className={styles.projectName}>{detail.name}</span>
          </Link>
        }
        leftExtra={
          <Tooltip title={sidebarToggleLabel}>
            <button
              type="button"
              className={styles.panelToggle}
              aria-label={sidebarToggleLabel}
              aria-expanded={!sidebarCollapsed}
              aria-controls="config-sidebar"
              onClick={toggleSidebar}
            >
              {sidebarCollapsed
                ? <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden />
                : <PanelLeftClose size={16} strokeWidth={1.75} aria-hidden />}
            </button>
          </Tooltip>
        }
        center={<div className={styles.skuNav}>
          <StageBar current={sku ? undefined : view} completed={done} onChange={setView} />
          <Button size="small" type={searchParams.get("xiaohongshu") === "1" ? "primary" : "default"} onClick={() => void navigate(`/projects/${detail.id}?view=setup&xiaohongshu=1&autofill=1`, { replace: true })}>小红书图文</Button>
        </div>}
        settingsOpen={settingsOpen}
        onSettingsOpenChange={setSettingsOpen}
      />

      <div className={styles.shell} data-collapsed={sidebarCollapsed}>
        <aside id="config-sidebar" className={styles.left} data-collapsed={sidebarCollapsed}>
          {sidebarCollapsed ? (
            <div className={styles.rail}>
              <button
                type="button"
                className={styles.railExpand}
                aria-label={sidebarToggleLabel}
                onClick={toggleSidebar}
              >
                <PanelLeftOpen size={16} strokeWidth={1.75} aria-hidden />
              </button>
              <span className={styles.railLabel}>配置面板</span>
            </div>
          ) : (
            <SetupPanel
              key={detail.id}
              detail={detail}
              onRatioChange={setDisplayRatio}
              selectedFixedShotIds={selectedFixedShotIds}
              onFixedShotIdsChange={setSelectedFixedShotIds}
              planJob={planJob}
              onPlanSubmitted={(job) => setSubmittedPlan({ projectId: detail.id, job })}
            />
          )}
        </aside>
        <main className={styles.preview}>
          {searchParams.get("xiaohongshu") === "1" ? (
            <SocialStudio key={detail.id} detail={detail} />
          ) : view === "setup" && sku ? (
            <SkuBatchPanel key={detail.id} detail={project.data} ratio={displayRatio ?? detail.imageAspectRatio} selected={sku} onSelect={openSku} />
          ) : view === "setup" ? (
            <div className={styles.setupPreview}>
              <div className={styles.previewHeader}>
                <p className={styles.eyebrow}>素材</p>
                <span className={styles.previewCount}>{detail.assets.length} 个素材</span>
              </div>
              <AssetsStage detail={detail} compact={false} />
            </div>
          ) : null}
          {view === "storyboard" ? (
            <StoryboardStage
              detail={regular!}
              selectedFixedShotIds={selectedFixedShotIds}
              onToggleFixedShot={(shotId) => setSelectedFixedShotIds((current) => current.includes(shotId) ? current.filter((id) => id !== shotId) : [...current, shotId])}
              onGenerated={() => setView("results")}
            />
          ) : null}
          {view === "results" ? <ResultsWorkspace detail={regular!} initialOutputId={searchParams.get("output")} /> : null}
        </main>
      </div>
    </div>
  );
}
