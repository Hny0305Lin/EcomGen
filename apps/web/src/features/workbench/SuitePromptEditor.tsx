import { App, Button, Input, Modal, Skeleton } from "antd";
import { RotateCcw } from "lucide-react";
import { useState } from "react";

import type { SuiteDetail, SuiteFileInput } from "../../api/adapters/suites";
import { useCreateUserSuite, useSuite, useUpdateUserSuite } from "../../api/hooks/useSuites";
import { errorText } from "../../lib/errorText";
import { SHOT_ROLE_LABEL } from "../../lib/roles";
import styles from "./SuitePromptEditor.module.css";

interface EditorProps {
  suiteId: string;
  selected: string[];
  onChange: (selection: string[]) => void;
  onCopy?: (name: string) => void;
  onClose: () => void;
}

/** 详情只在编辑时获取，列表的分镜摘要不含提示词和风格约束。 */
export function SuitePromptEditor(props: EditorProps) {
  const query = useSuite(props.suiteId);
  if (!query.isError && query.data && query.isFetchedAfterMount) {
    return <PromptForm {...props} suite={query.data} />;
  }
  return (
    <Modal open centered title="编辑套图分镜提示词" footer={null} onCancel={props.onClose}>
      {query.isError ? (
        <div role="alert">
          <p>读取套图失败，{errorText(query.error)}</p>
          <Button onClick={() => void query.refetch()}>重试</Button>
        </div>
      ) : <Skeleton active />}
    </Modal>
  );
}

function PromptForm({ suiteId, suite, selected, onChange, onCopy, onClose }: EditorProps & { suite: SuiteDetail }) {
  const { notification, modal } = App.useApp();
  const create = useCreateUserSuite();
  const update = useUpdateUserSuite();
  const saving = create.isPending || update.isPending;
  const prefix = `${suiteId}::`;
  const isSelected = (shotId: string) => selected.includes(prefix + shotId);
  const [active, setActive] = useState(() => Math.max(0, suite.shots.findIndex((shot) => isSelected(shot.shotId))));
  const [prompts, setPrompts] = useState(() => suite.shots.map((shot) => shot.promptTemplate));
  const shot = suite.shots[active]!;
  const changed = (index: number) => prompts[index]?.trim() !== suite.shots[index]?.promptTemplate;
  const dirty = suite.shots.filter((_, index) => changed(index)).length;
  const blank = prompts.findIndex((prompt) => !prompt.trim());
  // 内置套图和目录投放的文件不支持 PATCH，另存时由服务端派生新套图和分镜标识。
  const copy = suite.origin === "builtin" || !suite.createdAt;
  const [name, setName] = useState(() => suite.name.slice(0, 56) + "（副本）");
  const setPrompt = (value: string) => setPrompts((current) => current.map((text, i) => i === active ? value : text));
  const cancel = () => {
    if (saving) return;
    if (!dirty) return onClose();
    modal.confirm({ title: "放弃未保存的提示词修改？", okText: "放弃修改", cancelText: "继续编辑", onOk: onClose });
  };

  const save = async () => {
    if (saving || blank >= 0 || !dirty || (copy && !name.trim())) return;
    const { origin: _origin, createdAt: _created, updatedAt: _updated, id: _id, ...file } = suite;
    const body: SuiteFileInput = {
      ...file,
      schemaVersion: file.schemaVersion ?? 1,
      kind: "ecomgen.suite",
      name: copy ? name.trim() : suite.name,
      shots: file.shots.map(({ assetType: _assetType, ...item }, index) => ({
        ...item, promptTemplate: prompts[index]!.trim(),
      })),
    };
    try {
      if (copy) {
        const created = await create.mutateAsync(body);
        if (!created.id) throw new Error("未收到新套图的标识，请刷新套图库后查看。");
        // 只替换本套已选的分镜，不打乱跨套顺序，也不把未勾选的分镜加入生成。
        onChange(selected.map((id) => id.startsWith(prefix) ? created.id + id.slice(suiteId.length) : id));
        onCopy?.(created.name);
        notification.success({ title: `已另存「${created.name}」`, description: "可在「导入」中找到这套分镜。" });
      } else {
        await update.mutateAsync({ suiteId, body });
        notification.success({ title: `已更新 ${dirty} 个分镜的提示词`, description: "下次生成分镜时生效。" });
      }
      onClose();
    } catch (error) {
      notification.error({ title: "保存提示词失败", description: errorText(error) });
    }
  };

  return (
    <Modal
      open centered width={820} title="编辑套图分镜提示词"
      onCancel={cancel} onOk={() => void save()} confirmLoading={saving}
      cancelText="取消" cancelButtonProps={{ disabled: saving }} closable={!saving}
      okText={copy ? "另存为副本" : "保存提示词"}
      okButtonProps={{ disabled: !dirty || blank >= 0 || (copy && !name.trim()) }}
    >
      <div className={styles.header}>
        <strong>{suite.name}</strong>
        <span>{suite.shots.length} 个分镜{dirty > 0 && ` · 已修改 ${dirty} 个`}</span>
      </div>
      <div className={styles.editor}>
        <nav className={styles.list} aria-label="分镜列表">
          {suite.shots.map((item, index) => (
            <button type="button" key={item.shotId} aria-pressed={active === index} onClick={() => setActive(index)}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <span title={item.displayName}>{item.displayName}</span>
              {changed(index) && <i aria-label="已修改" />}
            </button>
          ))}
        </nav>
        <div className={styles.field}>
          <div className={styles.heading}>
            <span>{SHOT_ROLE_LABEL[shot.shotRole]} · {shot.displayName}</span>
            <Button type="text" size="small" icon={<RotateCcw size={13} />} disabled={!changed(active) || saving}
              onClick={() => setPrompt(shot.promptTemplate)}>还原此分镜</Button>
          </div>
          <Input.TextArea
            key={shot.shotId} aria-label={`${shot.displayName}提示词`}
            value={prompts[active]} onChange={(event) => setPrompt(event.target.value)}
            disabled={saving} status={blank === active ? "error" : undefined}
            style={{ height: "clamp(160px, 32vh, 330px)", lineHeight: 1.8, resize: "none" }}
          />
          {blank >= 0 ? (
            <p role="alert" className={styles.error}>第 {blank + 1} 个分镜的提示词不能为空。</p>
          ) : <p>建议保留 {"{product}"} 和 {"{style_lock}"} 等占位符，生成时会填入商品信息和统一风格。</p>}
        </div>
      </div>
      {copy && (
        <label className={styles.copyName}>副本名称
          <Input value={name} maxLength={60} disabled={saving} status={!name.trim() ? "error" : undefined}
            onChange={(event) => setName(event.target.value)} />
        </label>
      )}
      <p className={styles.note}>{copy
        ? "原模板保持不变。保存后，当前选中的分镜会切换到副本。"
        : "保存后，所有使用此模板的项目下次规划时都会使用新提示词。已有分镜和图片保持不变。"}</p>
    </Modal>
  );
}
