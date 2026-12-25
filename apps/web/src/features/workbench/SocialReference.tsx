import { Button, Checkbox, Input, Select } from "antd";
import { Camera, Hash, Type } from "lucide-react";
import { useState } from "react";
import type { Asset } from "../../api/adapters/projectDetail";
import { assetPreviewUrl } from "../../lib/assetUrl";
import { outfitIdeas, uniqueTags, type SocialCopy, type SocialPreferences } from "./socialDraft";
import styles from "./socialStudio.module.css";

const stylesList = [
  ["CLASSIC", "经典刊物"], ["PHOTO", "照片留白"], ["WARM", "暖棕大字"], ["NEON", "玫红描边"], ["HAND", "手写短句"],
] as const;
const directions = [
  { value: "GENERAL", label: "商品静物" }, { value: "APPAREL", label: "真人穿搭" },
  { value: "MIRROR", label: "衣柜前 · 镜前全身" }, { value: "DAILY", label: "窗边 · 自然随拍" },
];
const hints = {
  GENERAL: "商品全景、局部和使用场景，不引入人像。",
  APPAREL: "同款服装、同一位成年模特，背景按图文计划拍摄。",
  MIRROR: "衣柜前用手机遮脸。全身留出鞋尖和头顶，近景看搭配层次。",
  DAILY: "窗边柔光，舒展站姿或自然小动作，突出衣物原色和轮廓。",
};

type Props = {
  prefs: SocialPreferences;
  onChange: (prefs: SocialPreferences) => void;
  product?: Asset;
  page: number;
  count: number;
  copy: SocialCopy;
  onCopy: (copy: SocialCopy) => void;
};

/** 预览只使用本项目素材，不调用生成模型。 */
export function SocialReference({ prefs, onChange, product, page, count, copy, onCopy }: Props) {
  const { titles, tags } = outfitIdeas(prefs);
  const [previous, setPrevious] = useState<string>();
  const selected = uniqueTags(copy.tags).map(tag => tag.toLowerCase());
  const change = (patch: Partial<SocialPreferences>) => onChange({ ...prefs, ...patch });
  const title = prefs.style === "PHOTO" || !page ? "" : prefs.coverTitle.trim();
  return <section className={styles.panel} aria-label="穿搭创作参考">
    <div className={styles.heading}><div><small>02 / DIRECTION</small><h2>穿搭创作参考</h2></div><span className={styles.subtle}>按项目保存 · 自由组合</span></div>
    <div className={styles.reference}>
      <figure className={styles.proof}>
        <div className={styles.proofSheet} data-style={prefs.style}>
          {title && <strong style={{ fontSize: `${Math.min(prefs.style === "CLASSIC" ? 4 : 9, 87 / Array.from(title).length)}cqw` }}>{title}</strong>}
          <div className={styles.proofImage}>
            {product ? <img src={assetPreviewUrl(product)} alt="封面排版预览的商品原图"/> : <svg viewBox="0 0 216 235" aria-hidden="true">
              <path fill="#e8dbce" d="M0 0h216v235H0z"/><path d="M14 235V96a94 94 0 0 1 188 0v139" fill="#f7eee2"/>
              <path d="M99 35a9 9 0 1 1 11 9v10L52 81h112l-54-27" fill="none" stroke="#8c6a50" strokeWidth="2.5"/>
              <path d="M88 61l-35 17-27 83 21 9 22-55-3 80q43 9 85 0l-4-80 22 55 21-9-27-83-35-17q-19 29-40 0" fill="#9d5651"/>
              <path d="M87 61l21 39 21-39M108 100v98M66 187q42 8 84 0M30 153l19 9m119 0 19-9" stroke="#e9b7a0" strokeWidth="2" fill="none"/>
              {[113,131,149,167].map(y => <circle key={y} cx="114" cy={y} r="2.5" fill="#fff0dc"/>)}
            </svg>}
          </div>
          <div><span>AI 示意 · 案例演示</span><span>{String(page || 1).padStart(2,"0")} / {String(count).padStart(2,"0")}</span></div>
        </div>
        <figcaption>{product ? "商品原图" : "示意插画"} · {page ? "封面排版预览" : "大纲未选封面"}</figcaption>
      </figure>
      <div className={styles.referenceFields}>
        <div className={styles.heading}><strong><Camera size={15}/> 图片构图</strong>
          <Select aria-label="图片构图" value={prefs.image} options={directions} onChange={image => change({ image })}/>
        </div>
        <div className={styles.subtle}>{hints[prefs.image]}</div>
        <div className={styles.swatches} aria-label="封面画风">{stylesList.map(([value, label]) => <button type="button" key={value} aria-pressed={value === prefs.style} data-style={value} onClick={() => change({ style: value })}><i/>{label}</button>)}</div>
        <Input aria-label="封面短句" prefix="封面短句" disabled={prefs.style === "PHOTO" || !page} placeholder="留空不印标题" maxLength={20} showCount value={prefs.coverTitle} onChange={e => change({ coverTitle: e.target.value })}/>
        <div className={styles.subtle}>{prefs.style === "PHOTO" ? "照片留白仅保留页脚标记。" : "封面短句独立排版，发布标题可另写。"} 切换画风保留原稿。</div>
        <div className={styles.actions}>
          <Checkbox checked={prefs.shortTitle} onChange={e => change({ shortTitle: e.target.checked })}>口语短标题</Checkbox>
          <Checkbox checked={prefs.outfitTags} onChange={e => change({ outfitTags: e.target.checked })}>穿搭标签</Checkbox>
        </div>
      </div>
    </div>
    {(prefs.shortTitle || prefs.outfitTags) && <div className={styles.ideas}>
      <Input aria-label="已核实单品词" prefix="单品词" placeholder="可选，填写已核实的品名或配色" value={prefs.focus} maxLength={8} onChange={e => change({ focus: e.target.value })}/>
      {prefs.shortTitle && <div className={styles.actions}><Type size={14}/> <b>点击换标题</b>{titles.map(value => <Button key={value} size="small" type={copy.title === value ? "primary" : "default"} onClick={() => { setPrevious(copy.title); onCopy({ ...copy, title: value }); }}>{value}</Button>)}
        {previous !== undefined && <Button type="link" size="small" onClick={() => { onCopy({ ...copy, title: previous }); setPrevious(undefined); }}>撤销换标题</Button>}
      </div>}
      {prefs.outfitTags && <div className={styles.actions}><Hash size={14}/> <b>点击加标签</b>{tags.map(tag => <Button key={tag} size="small" disabled={selected.includes(tag.toLowerCase()) || selected.length >= 8} onClick={() => onCopy({ ...copy, tags: uniqueTags([...copy.tags, tag]) })}>#{tag}</Button>)}</div>}
      <div className={styles.subtle}>勾选项也会用于相应的 AI 帮写。点击候选只改对应字段，正文保留。</div>
    </div>}
  </section>;
}
