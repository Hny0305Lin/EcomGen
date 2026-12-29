import { App, Button, Result, Select, Skeleton } from "antd";
import { Aperture, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { api, unwrap } from "../../api/client";
import type { ProjectDetail, UpdateProjectInput } from "../../api/adapters/projectDetail";
import { useProject, useUpdateProject } from "../../api/hooks/useProjects";
import { useProviders } from "../../api/hooks/useProviders";
import { useProjectEvents } from "../../api/hooks/useProjectEvents";
import { AppTopbar } from "../../components/AppTopbar";
import { errorText } from "../../lib/errorText";
import { modelOptions } from "../../lib/modelOptions";
import { RESOLUTION_LABEL } from "../../lib/roles";
import { SkuBatchPanel } from "../workbench/SkuBatchPanel";
import { ASPECT_SELECT_OPTIONS, renderAspectOption } from "../workbench/aspectOptions";
import styles from "./SkuBatchesPage.module.css";

function modelKey(providerId: string | null, modelId: string | null): string {
  return providerId && modelId ? providerId + "::" + modelId : "";
}

function splitModelKey(value: string): { providerId: string; modelId: string } {
  const [providerId, modelId] = value.split("::");
  return { providerId: providerId ?? "", modelId: modelId ?? "" };
}

type GenerationSettings = Pick<ProjectDetail, "imageProviderId" | "imageModelId" | "imageResolution" | "imageAspectRatio">;

function BatchGenerationSettings({
  value,
  onChange,
}: {
  value: GenerationSettings;
  onChange: (next: GenerationSettings, body: UpdateProjectInput) => void;
}) {
  const providers = useProviders();
  const images = modelOptions(providers.data?.items ?? [], "image");
  const imageKey = modelKey(value.imageProviderId, value.imageModelId);
  return (
    <section className={styles.settingsCard} aria-label="批次出图参数">
      <div className={styles.settingsHeading}>
        <div>
          <div className={styles.settingsTitle}><SlidersHorizontal size={15} />出图参数</div>
          <p>新建批次会使用这里的模型、分辨率和比例。已预检批次仍按原参数授权。</p>
        </div>
        {providers.isPending ? <span className={styles.settingsState}>正在读取模型…</span> : null}
      </div>
      <div className={styles.settingsGrid}>
        <label>
          生图模型
          <Select
            aria-label="批次生图模型"
            value={images.some((item) => item.value === imageKey) ? imageKey : undefined}
            options={images}
            placeholder="选择生图模型"
            loading={providers.isPending}
            status={providers.isError ? "error" : undefined}
            onChange={(next) => onChange({ ...value, ...splitModelKey(next) }, { imageModel: splitModelKey(next) })}
          />
        </label>
        <label>
          分辨率
          <Select
            aria-label="批次分辨率"
            value={value.imageResolution}
            options={Object.entries(RESOLUTION_LABEL).map(([key, label]) => ({ value: key, label }))}
            onChange={(next) => onChange({ ...value, imageResolution: next }, { imageResolution: next })}
          />
        </label>
        <label>
          图片比例
          <Select
            aria-label="批次图片比例"
            value={value.imageAspectRatio}
            options={ASPECT_SELECT_OPTIONS}
            optionRender={renderAspectOption}
            onChange={(next) => onChange({ ...value, imageAspectRatio: next }, { imageAspectRatio: next })}
          />
        </label>
      </div>
      {providers.isError ? <p className={styles.settingsError}>模型列表加载失败，请到设置中检查 Provider。</p> : null}
    </section>
  );
}

export function SkuBatchWorkspacePage() {
  const { batchId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const projectIdFromUrl = searchParams.get("projectId") ?? undefined;
  const isNew = batchId === "new";
  const batchResult = useQuery({
    queryKey: ["sku-batches", "detail", batchId],
    queryFn: async () => unwrap(api.GET("/sku-batches/{batchId}", { params: { path: { batchId: batchId! } } })),
    enabled: Boolean(batchId && !isNew && !projectIdFromUrl),
  });
  const projectId = projectIdFromUrl ?? batchResult.data?.projectId;
  const project = useProject(projectId);
  const { notification } = App.useApp();
  const updateProject = useUpdateProject(projectId);
  const settingsSaveQueue = useRef(Promise.resolve());
  const [settings, setSettings] = useState<GenerationSettings>();
  useEffect(() => {
    if (!project.data) return;
    setSettings({
      imageProviderId: project.data.imageProviderId,
      imageModelId: project.data.imageModelId,
      imageResolution: project.data.imageResolution,
      imageAspectRatio: project.data.imageAspectRatio,
    });
  }, [project.data?.id, project.data?.updatedAt]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const initialSelection = isNew ? (searchParams.get("mode") === "local" ? "local" : "new") : batchId ?? "latest";
  const [selected, setSelected] = useState(initialSelection);
  useEffect(() => setSelected(initialSelection), [initialSelection]);
  useProjectEvents(projectId);

  const goToSelection = (next: string) => {
    setSelected(next);
    if (!projectId) return;
    if (next === "new") void navigate(`/sku-batches/new?projectId=${encodeURIComponent(projectId)}`);
    else if (next === "local") void navigate(`/sku-batches/new?projectId=${encodeURIComponent(projectId)}&mode=local`);
    else if (next.startsWith("copy-")) setSelected(next);
    else if (next !== "latest") void navigate(`/sku-batches/${encodeURIComponent(next)}?projectId=${encodeURIComponent(projectId)}`);
  };

  if (batchResult.isError) {
    return <Result status="error" title="批次加载失败" subTitle={errorText(batchResult.error)} extra={<Link to="/sku-batches"><Button>返回历史批次</Button></Link>} />;
  }
  if (!isNew && !projectId) {
    return <div className={styles.page}><AppTopbar current="sku-batches" settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} /><div className={styles.state}><Skeleton active paragraph={{ rows: 4 }} /></div></div>;
  }
  if (isNew && !projectId) {
    return <Result status="warning" title="需要选择项目" subTitle="新建批次时请从 SKU 图裂变入口选择所属项目。" extra={<Link to="/sku-batches"><Button>返回历史批次</Button></Link>} />;
  }
  if (project.isPending && projectId) {
    return <div className={styles.page}><AppTopbar current="sku-batches" settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} /><div className={styles.state}><Skeleton active paragraph={{ rows: 4 }} /></div></div>;
  }
  if (project.isError || !project.data) {
    return (
      <div className={styles.page}>
        <AppTopbar current="sku-batches" settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} />
        <Result status="error" title="项目上下文加载失败" subTitle={project.error ? errorText(project.error) : "请先选择所属项目"} extra={<Link to="/sku-batches"><Button>返回历史批次</Button></Link>} />
      </div>
    );
  }

  const currentSettings = settings ?? {
    imageProviderId: project.data.imageProviderId,
    imageModelId: project.data.imageModelId,
    imageResolution: project.data.imageResolution,
    imageAspectRatio: project.data.imageAspectRatio,
  };
  const saveSettings = (next: GenerationSettings, body: UpdateProjectInput) => {
    const previous = currentSettings;
    setSettings(next);
    settingsSaveQueue.current = settingsSaveQueue.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await updateProject.mutateAsync(body);
        } catch (error) {
          setSettings(previous);
          notification.error({ title: "保存出图参数失败", description: errorText(error) });
        }
      });
  };
  const detail = { ...project.data, ...currentSettings };

  return (
    <div className={styles.page}>
      <AppTopbar
        current="sku-batches"
        brand={<Link to="/sku-batches" className={styles.workspaceBrand}><Aperture size={19} /><span>SKU 图裂变</span></Link>}
        settingsOpen={settingsOpen}
        onSettingsOpenChange={setSettingsOpen}
      />
      <main className={styles.workspace}>
        <div className={styles.workspaceHeader}>
          <span>所属项目 · {project.data.name}</span>
        </div>
        <BatchGenerationSettings value={currentSettings} onChange={saveSettings} />
        <SkuBatchPanel
          key={project.data.id}
          detail={detail}
          ratio={currentSettings.imageAspectRatio}
          selected={selected}
          onSelect={goToSelection}
        />
      </main>
    </div>
  );
}
