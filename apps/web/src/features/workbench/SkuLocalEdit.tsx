import { App, Button, Input, Select } from "antd";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { skuRatioUnits, type SkuEditFields } from "@ecomgen/contracts";
import { api, unwrap } from "../../api/client";
import { qk } from "../../api/queryKeys";
import type { ProjectDetail, SkuBatch } from "../../api/adapters/projectDetail";
import { randomUuid } from "../../lib/randomUuid";
import { errorText } from "../../lib/errorText";
import { EditImageWorkspace, type SkuCanvas } from "./EditImageWorkspace";
import styles from "./workbench.module.css";

type Sku = SkuBatch["skus"][number];
export type EditSource = { row: Sku; image: SkuCanvas["image"]; kind: "ASSET" | "OUTPUT"; label: string };
/** 在用户授权前说明有无比例差异及最终画布处理方式。 */
export function ratioNotice(ratio: ProjectDetail["imageAspectRatio"], width?: number | null, height?: number | null) {
  const units = skuRatioUnits(ratio);
  if (!units) return "自动比例，保留合成画布或模型原始尺寸。";
  const mismatch = width && height && width * units[1] !== height * units[0];
  return (
    (mismatch ? "来源图 " + width + " × " + height + " 与当前比例 " + ratio + " 不一致。" : "") +
    "按 " +
    ratio +
    " 出图，画布比例不符时居中向外延展边缘，不裁切或拉伸原图。"
  );
}
/** 仅接受能输出单主体蒙版的项目模型。 */
export function availableSegment(detail: ProjectDetail) {
  const ref = detail.segmentationModel;
  return ref && ["fal", "grounded_sam", "gitee_sam3"].includes(ref.protocol ?? "fal") ? ref.modelId : undefined;
}
/** 不允许覆盖正在执行或外部费用状态未知的任务。 */
export function canSubmitSku(row: Sku) {
  return (
    row.status === "READY" ||
    row.status === "SUCCEEDED" ||
    (["CANCELLED", "FAILED"].includes(row.status) && row.retryable)
  );
}

/** 选区优先，文字定位只在用户明确提供部位并授权分割时启用。 */
export function SkuLocalEdit({
  source,
  batch,
  detail,
  close,
}: {
  source: EditSource;
  batch: SkuBatch;
  detail: ProjectDetail;
  close: () => void;
}) {
  const [id, setId] = useState(source.row.id);
  const [message, setMessage] = useState("");
  const [part, setPart] = useState("");
  const [warning, setWarning] = useState("");
  const { modal, notification } = App.useApp();
  const client = useQueryClient();
  const row = batch.skus.find((s) => s.id === id)!;
  const model = availableSegment(detail);
  const mutation = useMutation({
    mutationFn: async ({ fields, form }: { fields: SkuEditFields; form: FormData }) =>
      unwrap(
        api.POST("/sku-batches/{batchId}/skus/{skuId}/edit", {
          params: { path: { batchId: batch.id, skuId: id } },
          body: fields,
          bodySerializer: () => form,
        }),
      ),
    onError: (error) => notification.error({ title: "提交失败", description: errorText(error) }),
    onSuccess: () => {
      close();
      void client.invalidateQueries({ queryKey: qk.project(detail.id) });
    },
  });
  async function authorize(read: Parameters<SkuCanvas["render"]>[0]) {
    try {
      const { edit, protect, width, height } = await read();
      if (!edit && !part.trim()) return setWarning("希望改变商品的哪个部分？请涂抹、框选或填写具体部位。");
      if (!edit && !model)
        return setWarning("文字定位需要项目单主体分割模型。请先配置分割模型，或直接框选、涂抹要改的部位。");
      setWarning("");
      const form = new FormData();
      const fields: SkuEditFields = {
        sourceKind: source.kind,
        sourceId: source.image.id,
        sourceSkuId: source.row.id,
        requestId: randomUuid(),
        message: message.trim(),
        expectedAspectRatio: detail.imageAspectRatio,
        authorizeCharges: "true",
      };
      if (row.jobId) fields.previousJobId = row.jobId;
      if (part.trim()) fields.part = part.trim();
      if (edit) form.set("editMask", edit, "edit.png");
      else fields.segmentationModelId = model!;
      if (protect) form.set("protectMask", protect, "protect.png");
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      modal.confirm({
        title: "确认生成 " + row.skuCode + " · 1 张",
        zIndex: 1200,
        content: (
          <>
            <p>
              {source.label} → {row.skuCode} · {row.name}
            </p>
            <p>{ratioNotice(detail.imageAspectRatio, width, height)}</p>
            <p>
              {edit
                ? "仅修改选区内未保护的像素。"
                : "将调用 " + model + " 自动分割「" + part.trim() + "」，选区可能有误，分割可能额外计费。"}
            </p>
            <p>{message.trim()}</p>
            <p>将调用 {batch.preflight.modelId} 生成 1 张，按渠道计费，已有版本保留。</p>
          </>
        ),
        okText: "授权生成 1 张",
        cancelText: "取消",
        onOk: () => mutation.mutateAsync({ fields, form }),
      });
    } catch (e) {
      setWarning(errorText(e));
    }
  }
  return (
    <EditImageWorkspace
      projectId={detail.id}
      project={detail}
      assets={detail.assets}
      output={undefined}
      outputs={[]}
      onSelectOutput={() => undefined}
      onClose={close}
      skuCanvas={{
        image: source.image,
        render: (read) => (
          <>
            <strong>
              {source.label} · 当前比例 {detail.imageAspectRatio === "AUTO" ? "自动" : detail.imageAspectRatio}
            </strong>
            <label className={styles.fieldLabel}>
              保存为目标 SKU 的新版本
              <Select
                aria-label="目标 SKU"
                value={id}
                onChange={setId}
                options={batch.skus.map((s) => ({
                  label: s.skuCode + " · " + s.name + " " + (s.variant ?? ""),
                  value: s.id,
                  disabled: !canSubmitSku(s),
                }))}
              />
            </label>
            <p className={styles.editHint}>
              沿用来源图的商品与场景。灯串换色时请把灯泡、发光和需要同步变化的光晕及受光区域一起涂入，让邻近地面或物体上的反射随灯色自然变化；未受灯光影响的环境保持原样。
            </p>
            <label className={styles.fieldLabel}>
              希望改变商品的哪个部分？
              <Input
                aria-label="修改部位"
                value={part}
                maxLength={200}
                placeholder="已选区可留空，例如灯泡或杯盖"
                onChange={(e) => {
                  setPart(e.target.value);
                  setWarning("");
                }}
              />
            </label>
            <small>
              {model ? "未画选区时可按部位自动分割，可能额外计费。" : "当前未配置单主体分割，请框选或涂抹。"}
            </small>
            <Input.TextArea
              aria-label="修改要求"
              autoSize={{ minRows: 3, maxRows: 8 }}
              value={message}
              maxLength={2000}
              placeholder="例如，把这些灯泡改成蓝色"
              onChange={(e) => setMessage(e.target.value)}
            />
            {warning && (
              <p role="alert" className={styles.skuError}>
                {warning}
              </p>
            )}
            <Button
              type="primary"
              disabled={!message.trim() || !canSubmitSku(row)}
              loading={mutation.isPending}
              onClick={() => void authorize(read)}
            >
              确认局部修改
            </Button>
          </>
        ),
      }}
    />
  );
}
