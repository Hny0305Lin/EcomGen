import { Button, Empty, Image, Modal, Progress, Spin } from "antd";
import { Check, ScanSearch, Trash2, ZoomIn } from "lucide-react";
import { useEffect, useState } from "react";

import { hasActiveLibraryFilters, type LibraryFilters, type LibraryItem } from "../../api/adapters/library";
import { errorText } from "../../lib/errorText";
import { formatDateTime } from "../../lib/format";
import { exactCopies, type DuplicateGroup } from "./duplicateImages";
import { scanLibrary, type ScanResult } from "./scanLibrary";
import styles from "./DuplicateImagesDialog.module.css";

interface Props {
  filters: LibraryFilters;
  busy: boolean;
  onClose: () => void;
  onDelete: (items: LibraryItem[]) => void;
}

function GroupRow({ group, number, selected, onSelect, busy }: {
  group: DuplicateGroup;
  number: number;
  selected: Set<string>;
  onSelect: (ids: Set<string>) => void;
  busy: boolean;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const { items, exact } = group;
  const kept = items.filter((item) => !selected.has(item.id)).length;
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelect(next);
  };
  const keep = (bestOnly: boolean) => {
    const next = new Set(selected);
    items.forEach(({ id }, index) => {
      if (bestOnly && index > 0) next.add(id);
      else next.delete(id);
    });
    onSelect(next);
  };
  return (
    <section className={styles.group} aria-label={`第 ${number} 组`}>
      <div className={styles.row}>
        <strong>第 {String(number).padStart(2, "0")} 组</strong>
        <span className={exact ? styles.exact : styles.similar}>{exact ? "完全相同" : "画面相似"}</span>
        <span className={styles.meta}>{items.length} 张</span>
        {!kept && <span className={styles.warning}>请至少保留一张</span>}
        <div className={styles.groupActions}>
          <Button size="small" disabled={busy} onClick={() => keep(true)}>保留最佳</Button>
          <Button size="small" disabled={busy || kept === items.length} onClick={() => keep(false)}>全部保留</Button>
        </div>
      </div>
      <div className={styles.cards}>
        {items.map((item, index) => {
          const checked = selected.has(item.id);
          const suggested = index === 0 && !checked;
          return (
            <div className={styles.card} key={item.id} data-checked={checked} data-best={suggested}>
              <button type="button" className={styles.choice} role="checkbox" aria-checked={checked} disabled={busy}
                aria-label={`删除 ${item.name} · ${item.projectName}`} onClick={() => toggle(item.id)}>
                <img src={item.thumbnailUrl} alt="" loading="lazy" />
                <span className={styles.mark}>{checked && <Check size={14} strokeWidth={3} />}</span>
                <span className={styles.status}>{checked ? "待删除" : suggested ? "建议保留" : "保留"}</span>
                <span className={styles.details}>
                  <strong title={item.name}>{item.name}</strong>
                  <span title={item.projectName}>{item.projectName}</span>
                  <span>{item.width && item.height ? `${item.width} × ${item.height} · ` : ""}{formatDateTime(item.createdAt)}</span>
                </span>
              </button>
              <button type="button" className={styles.zoom} aria-label={`查看原图 ${item.name}`} onClick={() => setPreview(index)}>
                <ZoomIn size={16} />
              </button>
            </div>
          );
        })}
      </div>
      {preview !== null && <Image.PreviewGroup items={items.map((item) => item.url)} preview={{
        open: true, current: preview, onChange: (current) => setPreview(current),
        onOpenChange: (open) => { if (!open) setPreview(null); },
      }} />}
    </section>
  );
}

/** 查重独立于主网格的勾选，只有点击「删除所选」才提交。 */
export function DuplicateImagesDialog({ filters, busy, onClose, onDelete }: Props) {
  const [attempt, setAttempt] = useState(0);
  const [percent, setPercent] = useState(0);
  const [failure, setFailure] = useState("");
  const [result, setResult] = useState<ScanResult>();
  const [selected, setSelected] = useState(new Set<string>());

  useEffect(() => {
    const controller = new AbortController();
    setResult(undefined);
    setPercent(0);
    setFailure("");
    void scanLibrary(filters, controller.signal, setPercent).then((scan) => {
      if (controller.signal.aborted) return;
      setResult(scan);
      setSelected(exactCopies(scan.groups));
    }).catch((error) => {
      if (!controller.signal.aborted) setFailure(errorText(error));
    });
    return () => controller.abort();
  }, [filters, attempt]);

  const groups = result?.groups ?? [];
  const exactCount = groups.filter((group) => group.exact).length;
  const allChecked = groups.some((group) => group.items.every((item) => selected.has(item.id)));
  const scope = hasActiveLibraryFilters(filters) ? "当前筛选结果" : "全部资产";
  const retry = <Button size="small" disabled={busy} onClick={() => setAttempt((n) => n + 1)}>重新扫描</Button>;
  return (
    <Modal open centered width={1100} footer={null} onCancel={onClose} closable={!busy} keyboard={!busy} mask={{ closable: false }}
      title={<div className={styles.heading}><ScanSearch size={19} />识别重复图片并删除<span>{scope} · 本地比对</span></div>}>
      {!result ? (
        <div className={styles.state} role="status">
          {failure ? <><span>扫描失败，{failure}</span>{retry}</> : <>
            <Spin />正在比对{scope}中的图片…
            <Progress percent={percent} size="small" style={{ maxWidth: 320 }} />
            <Button onClick={onClose}>取消扫描</Button>
          </>}
        </div>
      ) : (
        <div className={styles.review}>
          <div className={styles.stats}>
            <span>扫描图片<strong>{result.total} 张</strong></span>
            <span>完全相同<strong>{exactCount} 组</strong></span>
            <span>画面相似<strong>{groups.length - exactCount} 组</strong></span>
            <span>已选删除<strong aria-live="polite">{selected.size} 张</strong></span>
          </div>
          {result.failed > 0 && <div className={styles.row} role="alert">
            <span className={styles.warning}>{result.failed} 张缩略图读取失败，已仅按文件内容查重。</span>{retry}
          </div>}
          {groups.length ? <>
            <div className={styles.row}>
              <span className={styles.hint}>默认只勾选完全相同的副本。相似图片请核对颜色和细节。</span>
              <div className={styles.groupActions}>
                <Button disabled={busy} onClick={() => setSelected(exactCopies(groups))}>仅选完全重复</Button>
                <Button disabled={busy} title="优先保留分辨率最高的图片，分辨率相同则保留最新的图片"
                  onClick={() => setSelected(new Set(groups.flatMap(({ items }) => items.slice(1).map(({ id }) => id))))}>每组保留最佳</Button>
                <Button disabled={busy || !selected.size} onClick={() => setSelected(new Set())}>清空选择</Button>
              </div>
            </div>
            <div className={styles.results}>
              {groups.map((group, index) => <GroupRow key={group.items[0]!.id} number={index + 1}
                group={group} busy={busy} selected={selected} onSelect={setSelected} />)}
            </div>
          </> : <Empty className={styles.empty} description={result.failed ? "已比对的图片中未发现重复项" : "未发现重复或相似图片"} />}
          <div className={styles.row}>
            {groups.length > 0 && <span className={allChecked ? styles.warning : styles.hint}>
              {allChecked ? "每组至少保留一张，请调整勾选。" : "仅从资产库删除，保留来源项目和工坊中的原图。"}
            </span>}
            <div className={styles.groupActions}>
              <Button onClick={onClose} disabled={busy}>{groups.length ? "取消" : "关闭"}</Button>
              {groups.length > 0 && <Button danger type="primary" icon={<Trash2 size={15} />} disabled={!selected.size || allChecked}
                loading={busy} onClick={() => onDelete(groups.flatMap(({ items }) => items.filter((item) => selected.has(item.id))))}>
                删除所选{selected.size ? `（${selected.size}）` : ""}
              </Button>}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
