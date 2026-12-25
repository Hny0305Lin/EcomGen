import { Button, Result, Skeleton } from "antd";
import { ArrowLeft, Aperture } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { api, unwrap } from "../../api/client";
import { useProject } from "../../api/hooks/useProjects";
import { useProjectEvents } from "../../api/hooks/useProjectEvents";
import { AppTopbar } from "../../components/AppTopbar";
import { errorText } from "../../lib/errorText";
import { SkuBatchPanel } from "../workbench/SkuBatchPanel";
import styles from "./SkuBatchesPage.module.css";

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
          <Button type="text" icon={<ArrowLeft size={15} />} onClick={() => void navigate("/sku-batches")}>所有批次</Button>
          <span>项目上下文 · {project.data.name}</span>
        </div>
        <SkuBatchPanel
          key={project.data.id}
          detail={project.data}
          ratio={project.data.imageAspectRatio}
          selected={selected}
          onSelect={goToSelection}
        />
      </main>
    </div>
  );
}
