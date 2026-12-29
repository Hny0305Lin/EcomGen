import { App, Button, Empty, Input, Modal, Select, Table, Tag } from "antd";
import type { TableColumnsType } from "antd";
import { Plus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router";

import { useDeleteSkuBatch, useSkuBatchHistory } from "../../api/hooks/useSkuBatchHistory";
import { useProjects } from "../../api/hooks/useProjects";
import type { components } from "../../api/schema";
import { AppTopbar } from "../../components/AppTopbar";
import { errorText } from "../../lib/errorText";
import styles from "./SkuBatchesPage.module.css";

type Batch = components["schemas"]["SkuBatchHistoryItem"];
const labels: Record<Batch["status"], string> = {
  DRAFT: "待预检",
  PRECHECKED: "待授权",
  QUEUED: "排队中",
  RUNNING: "生成中",
  AWAITING_CONFIRMATION: "待确认样图",
  PARTIAL: "部分完成",
  SUCCEEDED: "已完成",
  FAILED: "失败",
};

export function SkuBatchesPage() {
  const navigate = useNavigate();
  const { modal, notification } = App.useApp();
  const history = useSkuBatchHistory();
  const projects = useProjects();
  const remove = useDeleteSkuBatch();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [projectId, setProjectId] = useState<string>();
  const [search, setSearch] = useState("");
  const keyword = search.trim().toLocaleLowerCase();
  const batches = useMemo(() => {
    const items = history.data ?? [];
    return keyword
      ? items.filter((batch) =>
          [batch.projectName, ...batch.skus.flatMap((sku) => [sku.name, sku.skuCode, sku.variant ?? ""])]
            .some((value) => value.toLocaleLowerCase().includes(keyword)),
        )
      : items;
  }, [history.data, keyword]);

  const openBatch = (batch: Batch) => {
    void navigate(`/sku-batches/${encodeURIComponent(batch.id)}`);
  };
  const columns: TableColumnsType<Batch> = [
    {
      title: "批次",
      key: "batch",
      render: (_, batch) => (
        <button type="button" className={styles.batchLink} onClick={() => openBatch(batch)}>
          <strong>{batch.skus[0]?.name || "未命名商品"}</strong>
          <span>{batch.composition === "RECOLOR"
            ? "换色 · " + batch.preflight.originalColor + " → " + batch.skus.map((row) => row.variant).join("、")
            : (batch.skus[0]?.skuCode || "") + (batch.skus.length > 1 ? " 等 " + batch.skus.length + " 款" : "")}</span>
        </button>
      ),
    },
    { title: "所属项目", dataIndex: "projectName", key: "projectName", width: 200, ellipsis: true },
    { title: "SKU 数", key: "count", width: 92, render: (_, batch) => `${batch.skus.length} 款` },
    { title: "状态", key: "status", width: 128, render: (_, batch) => <Tag color={batch.status === "SUCCEEDED" ? "green" : batch.status === "FAILED" ? "red" : "blue"}>{labels[batch.status]}</Tag> },
    { title: "创建时间", dataIndex: "createdAt", key: "createdAt", width: 172, render: (value: string) => new Date(value).toLocaleString() },
    {
      title: "",
      key: "actions",
      width: 84,
      align: "right",
      render: (_, batch) => (
        <Button
          type="text"
          danger
          icon={<Trash2 size={15} />}
          aria-label={`删除 ${batch.skus[0]?.name || "该批次"}`}
          title={batch.status === "QUEUED" || batch.status === "RUNNING" ? "生成中的批次暂不能删除" : "删除批次"}
          disabled={batch.status === "QUEUED" || batch.status === "RUNNING" || remove.isPending}
          onClick={() => confirmDelete(batch)}
        />
      ),
    },
  ];

  function confirmDelete(batch: Batch) {
    modal.confirm({
      title: "删除历史批次？",
      icon: <Trash2 size={19} color="var(--danger)" />,
      content: `将删除“${batch.skus[0]?.name || "未命名商品"}”的批次和 SKU 行。已生成图片及项目素材会保留。`,
      okText: "删除批次",
      okType: "danger",
      cancelText: "取消",
      async onOk() {
        try {
          await remove.mutateAsync(batch.id);
          notification.success({ title: "批次已删除" });
        } catch (error) {
          notification.error({ title: "删除失败", description: errorText(error) });
          throw error;
        }
      },
    });
  }

  function startBatch(recolor = false) {
    if (!projectId) return;
    setNewOpen(false);
    void navigate("/sku-batches/new?projectId=" + encodeURIComponent(projectId) + (recolor ? "&mode=local" : ""));
  }

  return (
    <div className={styles.page}>
      <AppTopbar current="sku-batches" settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} />
      <main className={styles.content}>
        <header className={styles.header}>
          <div>
            <h1>SKU 图裂变</h1>
            <p>跨项目管理批次，打开批次后在所属项目中继续查看或编辑。</p>
          </div>
          <Button type="primary" icon={<Plus size={15} />} onClick={() => setNewOpen(true)}>新批次</Button>
        </header>

        <div className={styles.toolbar}>
          <Input
            allowClear
            className={styles.search}
            prefix={<Search size={14} />}
            placeholder="搜索项目、商品或 SKU 编号"
            aria-label="搜索 SKU 历史批次"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <span className={styles.count}>{batches.length} 个批次</span>
        </div>

        {history.isError ? (
          <div className={styles.state} role="alert">
            <p>历史批次加载失败 · {errorText(history.error)}</p>
            <Button onClick={() => void history.refetch()}>重新加载</Button>
          </div>
        ) : history.isPending ? (
          <div className={styles.state}>正在读取历史批次…</div>
        ) : batches.length === 0 ? (
          <div className={styles.state}><Empty description={keyword ? "没有匹配的历史批次" : "还没有 SKU 批次"} /></div>
        ) : (
          <Table<Batch>
            rowKey="id"
            className={styles.table}
            columns={columns}
            dataSource={batches}
            pagination={{ pageSize: 20, showSizeChanger: true, pageSizeOptions: [20, 50, 100], showTotal: (total) => `共 ${total} 个批次` }}
            onRow={(batch) => ({ onDoubleClick: () => openBatch(batch) })}
          />
        )}
      </main>

      <Modal
        title="新建 SKU 批次"
        open={newOpen}
        onCancel={() => setNewOpen(false)}
        footer={[
          <Button key="scene" disabled={!projectId} onClick={() => startBatch()}>多 SKU 裂变场景</Button>,
          <Button key="color" type="primary" disabled={!projectId} onClick={() => startBatch(true)}>统一场景与本体，裂变颜色</Button>,
        ]}
        destroyOnHidden
      >
        <p className={styles.modalHint}>选择项目作为本批次的模型与输出归属。</p>
        <Select
          showSearch
          optionFilterProp="label"
          loading={projects.isPending}
          status={projects.isError ? "error" : undefined}
          placeholder="选择所属项目"
          aria-label="新批次所属项目"
          style={{ width: "100%" }}
          value={projectId}
          options={(projects.data?.items ?? []).map((project) => ({ value: project.id, label: project.name }))}
          onChange={setProjectId}
          notFoundContent={projects.isPending ? "正在读取项目…" : "没有可用项目"}
        />
        {projects.isError && <Button type="link" onClick={() => void projects.refetch()}>重新加载项目</Button>}
        <p className={styles.modalHint}>SKU 专用图片不受项目素材库图片数量上限影响。</p>
      </Modal>
    </div>
  );
}
