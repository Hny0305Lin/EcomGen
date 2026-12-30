import { App, Button, Input, Modal, Select } from "antd";
import { FIXED_STORYBOARD_SHOTS, dressFormShotFromAssetType, fixedShotFromAssetType } from "@ecomgen/contracts";
import { ECOMMERCE_SKILL_RECIPES } from "@ecomgen/ecom-skill";
import { motion } from "motion/react";
import { Check, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import type { Output, ProjectDetail, StoryboardItem } from "../../api/adapters/projectDetail";
import { useCreateGenerationJobs } from "../../api/hooks/useGeneration";
import { useConfirmStoryboard, useDeleteStoryboardItem, useStoryboard, useUpdateStoryboardItem } from "../../api/hooks/useStoryboard";
import { useTemplateNames } from "../../api/hooks/useTemplates";
import { isApiError } from "../../api/errors";
import { transition } from "../../design/motion";
import { errorText } from "../../lib/errorText";
import { itemDisplayName } from "../../lib/itemName";
import { outputPreviewUrl, outputThumbnailUrl } from "../../lib/assetUrl";
import { isGenerationLocked } from "../../lib/generateSelection";
import { StoryboardInspector } from "./StoryboardInspector";
import styles from "./workbench.module.css";

export function StoryboardStage({
  detail,
  selectedFixedShotIds,
  onToggleFixedShot,
  onGenerated,
}: {
  detail: ProjectDetail;
  selectedFixedShotIds?: string[];
  onToggleFixedShot?: (shotId: string) => void;
  onGenerated?: () => void;
}) {
  const fixedShotIds = selectedFixedShotIds ?? [];
  const toggleFixedShot = onToggleFixedShot ?? (() => undefined);
  const { notification } = App.useApp();
  const board = useStoryboard(detail.id);
  const confirm = useConfirmStoryboard(detail.id);
  const remove = useDeleteStoryboardItem(detail.id);
  const update = useUpdateStoryboardItem(detail.id);
  const generate = useCreateGenerationJobs(detail.id);
  const templateNames = useTemplateNames();
  const storyboard = board.data?.storyboard ?? detail.storyboard;
  const allItems = board.data?.items ?? detail.items;
  const latestVersion = storyboardVersion(allItems, storyboard?.version);
  const versions = versionOptions(allItems);
  const [historyVersion, setHistoryVersion] = useState<number | null>(null);
  const activeVersion = historyVersion !== null && versions.includes(historyVersion) ? historyVersion : latestVersion;
  const items = allItems.filter((item) => (item.storyboardVersion ?? latestVersion) === activeVersion);
  const outputsByItem = new Map<string, typeof detail.outputs[number]>();
  for (const output of detail.outputs) {
    if (output.editSessionId) continue;
    const current = outputsByItem.get(output.storyboardItemId);
    if (!current || output.createdAt > current.createdAt) outputsByItem.set(output.storyboardItemId, output);
  }
  const locked = storyboard?.status === "CONFIRMED";
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const editing = items.find((item) => item.id === editingId);
  useEffect(() => {
    setHistoryVersion(null);
    setEditingId(null);
  }, [latestVersion]);
  const expected = items.reduce((sum, item) => sum + item.candidateCount, 0);
  const selectedItems = items.filter((item) => selectedIds.includes(item.id));
  const selectedExpected = selectedItems.reduce((sum, item) => sum + item.candidateCount, 0);
  const allSelected = selectedItems.length === items.length;

  const visibleItemIdsKey = items.map((item) => item.id).join("\u0000");
  useEffect(() => {
    const visibleItemIds = new Set(visibleItemIdsKey ? visibleItemIdsKey.split("\u0000") : []);
    setSelectedIds((current) => {
      const next = current.filter((id) => visibleItemIds.has(id));
      if (next.length === current.length && next.every((id, index) => id === current[index])) return current;
      return next;
    });
  }, [visibleItemIdsKey]);

  const requestDelete = (item: StoryboardItem) => {
    Modal.confirm({
      title: "删除这个分镜？",
      content: "删除后将从当前分镜列表移除，且无法恢复。",
      okText: "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(item.id);
          if (editingId === item.id) setEditingId(null);
        } catch (error) {
          notification.error({ title: "分镜删除失败", description: errorText(error) });
          throw error;
        }
      },
    });
  };

  const onConfirmAndGenerate = async (itemIds: string[]) => {
    if (!storyboard || itemIds.length === 0) return;
    try {
      if (!locked) {
        await confirm.mutateAsync(storyboard.version);
      }
      await generate.mutateAsync({ storyboardItemIds: itemIds });
      onGenerated?.();
    } catch (error) {
      if (isApiError(error) && error.code === "CONFLICT") {
        notification.error({ title: "分镜已被其他操作更新" });
        void board.refetch();
        return;
      }
      notification.error({ title: locked ? "生成失败" : "确认失败", description: errorText(error) });
    }
  };

  const toggleSelection = (itemId: string) => {
    setSelectedIds((current) =>
      current.includes(itemId) ? current.filter((id) => id !== itemId) : [...current, itemId],
    );
  };

  return (
    <div className={styles.storyboardStage}>
      <section className={styles.fixedShotRange} aria-label="固定分镜范围">
        <div className={styles.fixedShotRangeHeader}>
          <h2>固定分镜范围</h2>
          <span>常驻选项</span>
        </div>
        <p className={styles.fixedShotRangeHint}>选择固定镜头后，点击左侧「生成分镜」将它加入本次规划。点击分镜卡片可查看和修改，勾选后点击「确认并生成」出图。</p>
        <div className={styles.fixedShotRangeChoices} role="group" aria-label="固定分镜选项">
          {FIXED_STORYBOARD_SHOTS.map((shot) => (
            <button
              key={shot.id}
              type="button"
              className={styles.fixedShotRangeOption}
              data-on={fixedShotIds.includes(shot.id)}
              aria-pressed={fixedShotIds.includes(shot.id)}
              title={shot.intent}
              onClick={() => toggleFixedShot(shot.id)}
            >
              {shot.label}
            </button>
          ))}
        </div>
      </section>
      {versions.length > 1 ? (
        <div className={styles.storyboardHistory} aria-label="分镜批次">
          <span>查看分镜批次</span>
          <Select size="small" value={activeVersion} options={versions.map((version) => ({ value: version, label: version === latestVersion ? `第 ${version} 批 · 最新` : `第 ${version} 批` }))} onChange={setHistoryVersion} />
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className={styles.placeholder}>
          <h2>还没有分镜</h2>
          <p>在左侧完成配置并点击「生成分镜」。分镜生成后会显示在这里，等你确认后再出图。</p>
        </div>
      ) : (
        <div className={styles.boardWrap}>
          <motion.div
            className={styles.board}
            data-locked={locked}
            animate={locked ? { opacity: [0.96, 1] } : { opacity: 1 }}
            transition={transition.fast}
          >
            {groupStoryboardItems(items).map((group) => (
              <section className={styles.storyboardGroup} key={group.key} aria-label={group.label}>
                <div className={styles.storyboardGroupHeader}><h2>{group.label}</h2><span>{group.items.length} 个分镜</span></div>
                <div className={styles.storyboardGroupGrid}>{group.items.map((item) => {
              const label = itemDisplayName(item, templateNames);
              const fixedShot = fixedShotFromAssetType(item.assetType);
              return (
                <StoryboardCard
                  key={item.id}
                  item={item}
                  label={label}
                  selected={item.id === editingId}
                  checked={selectedIds.includes(item.id)}
                  deletable={!isGenerationLocked(item) && !fixedShot && !dressFormShotFromAssetType(item.assetType)?.required}
                  deleting={remove.isPending}
                  onSelect={() => setEditingId(item.id)}
                  onToggle={() => toggleSelection(item.id)}
                  onDelete={() => requestDelete(item)}
                  preview={outputsByItem.get(item.id)}
                />
              );
            })}</div></section>
            ))}
          </motion.div>

          <div className={styles.confirmBar}>
            <div className={styles.selectionSummary} aria-live="polite">
              <strong>{selectedItems.length} 个已选分镜</strong>
              <span>共 {items.length} 个 · 预计 {selectedExpected}/{expected} 张候选</span>
            </div>
            <div className={styles.confirmActions}>
              <Button className={styles.selectAllAction} onClick={() => setSelectedIds(allSelected ? [] : items.map((item) => item.id))}>
                {allSelected ? "取消全选" : "全选"}
              </Button>
              <Button
                type="primary"
                className={styles.selectedGenerateAction}
                loading={confirm.isPending || generate.isPending}
                disabled={!storyboard || selectedItems.length === 0}
                onClick={() => void onConfirmAndGenerate(selectedItems.map((item) => item.id))}
              >
                确认并生成
              </Button>
            </div>
          </div>

          <Modal
            open={Boolean(editing)}
            title={editing ? <StoryboardTitleEditor item={editing} editable={!isGenerationLocked(editing) && !fixedShotFromAssetType(editing.assetType)} onSave={(displayName) => update.mutateAsync({ itemId: editing.id, body: { displayName } })} /> : "编辑分镜"}
            footer={null}
            onCancel={() => setEditingId(null)}
            width={560}
            destroyOnHidden
          >
            {editing ? (
              // key 按分镜 ID 重建实例：切换分镜视为卸载，Inspector 关闭前的未保存修改走 flush
              <StoryboardInspector
                key={editing.id}
                projectId={detail.id}
                item={editing}
                templates={templateNames}
              />
            ) : null}
          </Modal>
        </div>
      )}
    </div>
  );
}

function StoryboardTitleEditor({
  item,
  editable,
  onSave,
}: {
  item: StoryboardItem;
  editable: boolean;
  onSave: (displayName: string) => Promise<unknown>;
}) {
  const { notification } = App.useApp();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.displayName);

  useEffect(() => setValue(item.displayName), [item.displayName]);

  const save = async () => {
    const next = value.trim();
    if (!next || next === item.displayName) {
      setValue(item.displayName);
      setEditing(false);
      return;
    }
    try {
      await onSave(next);
      setEditing(false);
    } catch (error) {
      notification.error({ title: "显示名称保存失败", description: errorText(error) });
    }
  };

  if (editing && editable) {
    return (
      <Input
        autoFocus
        value={value}
        maxLength={80}
        aria-label="分镜显示名称"
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => void save()}
        onPressEnter={() => void save()}
      />
    );
  }

  return editable ? (
    <button type="button" className={styles.modalTitleButton} onClick={() => setEditing(true)} title="点击编辑显示名称">
      {item.displayName || item.assetType}
    </button>
  ) : (
    <span className={styles.modalTitleButton}>{item.displayName || item.assetType}</span>
  );
}

function StoryboardCard({
  item,
  label,
  selected,
  checked,
  deletable,
  deleting,
  onSelect,
  onToggle,
  onDelete,
  preview,
}: {
  item: StoryboardItem;
  label: string;
  selected: boolean;
  checked: boolean;
  deletable: boolean;
  deleting: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onDelete: () => void;
  preview?: Pick<Output, "id" | "hash" | "url">;
}) {
  const risks = item.riskFlags.length;
  return (
    <div className={styles.shotCardWrap}>
      <button
        type="button"
        className={styles.shotPick}
        role="checkbox"
        aria-checked={checked}
        aria-label={`选择${label}`}
        title={checked ? "取消选择" : "选择分镜"}
        onClick={onToggle}
      >
        {checked ? <Check size={15} strokeWidth={2.5} aria-hidden /> : null}
      </button>
      <button
        type="button"
        className={styles.shotCard}
        data-selected={selected}
        data-picked={checked}
        aria-label={`${label} 分镜`}
        onClick={onSelect}
      >
        <div className={styles.shotHero} data-mode={item.mode}>
          {preview ? <img src={outputThumbnailUrl(preview) ?? outputPreviewUrl(preview)} alt="" className={styles.shotPreview} loading="lazy" /> : null}
          <span className={styles.shotType}>{label}</span>
          {risks > 0 ? (
            <span className={styles.riskMark} aria-label={`${risks} 条风险`}>
              <TriangleAlert size={14} strokeWidth={1.75} />
              {risks}
            </span>
          ) : null}
        </div>
      </button>
      {deletable ? (
        <button
          type="button"
          className={styles.shotDelete}
          aria-label={`删除${label}`}
          title="删除分镜"
          disabled={deleting}
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
        >
          <Trash2 size={14} strokeWidth={1.75} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function groupStoryboardItems(items: readonly StoryboardItem[]): Array<{ key: string; label: string; items: StoryboardItem[] }> {
  const groups: Array<{ key: string; label: string; items: StoryboardItem[] }> = [];
  for (const item of items) {
    const recipe = item.ecommerceSkillRecipeIds?.[0] ? ECOMMERCE_SKILL_RECIPES.find((entry) => entry.id === item.ecommerceSkillRecipeIds?.[0]) : undefined;
    const label = recipe?.name ?? (dressFormShotFromAssetType(item.assetType) ? "服装人台多视角" : item.shotRole === "HERO" ? "主图" : item.shotRole === "DETAIL" ? "商品细节" : item.shotRole === "SCENE" ? "使用场景" : "其他分镜");
    const key = recipe?.id ?? `role:${item.shotRole ?? "OTHER"}`;
    let group = groups.find((entry) => entry.key === key);
    if (!group) { group = { key, label, items: [] }; groups.push(group); }
    group.items.push(item);
  }
  return groups;
}

function storyboardVersion(items: readonly StoryboardItem[], fallback?: number): number {
  return fallback ?? Math.max(1, ...items.map((item) => item.storyboardVersion ?? 1));
}

function versionOptions(items: readonly StoryboardItem[]): number[] {
  return [...new Set(items.map((item) => item.storyboardVersion).filter((version): version is number => typeof version === "number"))].sort((a, b) => b - a);
}
