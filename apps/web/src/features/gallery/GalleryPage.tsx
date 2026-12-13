import { Alert, Button, Empty, Input, Modal, Select, Skeleton } from "antd";
import { ArrowUpRight, ChevronRight, FolderOpen, ImageOff, Images, Search, Shirt, UserRound } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { GALLERY_VIEW_LABELS, SERIES_SOURCE_LABELS, type GalleryView } from "@ecomgen/contracts";

import { useGalleryAlbums, useGalleryImages } from "../../api/hooks/useGallery";
import { useModels } from "../../api/hooks/useModels";
import { useProjectEvents } from "../../api/hooks/useProjectEvents";
import type { components } from "../../api/schema.d.ts";
import { AppTopbar } from "../../components/AppTopbar";
import { assetPreviewUrl, outputPreviewUrl, outputThumbnailUrl } from "../../lib/assetUrl";
import { errorText } from "../../lib/errorText";
import { formatDateTime } from "../../lib/format";
import styles from "./GalleryPage.module.css";

type Album = components["schemas"]["GalleryAlbumList"]["items"][number];
type GalleryPageData = components["schemas"]["GalleryImagePage"];
type GalleryImage = GalleryPageData["items"][number];
type GarmentAsset = GalleryPageData["productAssets"][number];
type View = GalleryView | "ALL" | "PRODUCT";

const VIEWS: Array<{ id: View; label: string }> = [
  { id: "ALL", label: "全部成图" },
  ...Object.entries(GALLERY_VIEW_LABELS).map(([id, label]) => ({ id: id as GalleryView, label })),
  { id: "PRODUCT", label: "服装原图" },
];
const ROLE_LABELS: Record<string, string> = {
  ...SERIES_SOURCE_LABELS,
  PRODUCT_TRUTH: "商品实拍",
  STYLE_REFERENCE: "参考图",
  LAYOUT_REFERENCE: "版式参考",
  PACKAGING: "包装参考",
};

function GalleryPhoto({ original, hash, alt, full = false }: { original: string; hash: string; alt: string; full?: boolean }) {
  const [status, setStatus] = useState<"thumbnail" | "original" | "missing">(full ? "original" : "thumbnail");
  if (status === "missing") return <span className={styles.missingImage} role="img" aria-label="图片暂不可用"><ImageOff size={24} aria-hidden /></span>;
  const src = status === "thumbnail" ? outputThumbnailUrl({ hash }) ?? original : original;
  return <img src={src} alt={alt} loading={full ? "eager" : "lazy"} decoding="async" onError={() => setStatus(src === original ? "missing" : "original")} />;
}

function projectResult(projectId: string, outputId?: string) {
  return `/projects/${projectId}?view=results${outputId ? `&output=${outputId}` : ""}`;
}

function ImageDetails({ image, album, onClose }: { image: GalleryImage; album: Album; onClose: () => void }) {
  const original = outputPreviewUrl(image);
  return (
    <Modal open title={image.title} width={1060} footer={null} onCancel={onClose}>
      <div className={styles.detail}>
        <div className={styles.detailPhoto}><GalleryPhoto original={original} hash={image.hash} alt={image.title} full /></div>
        <div className={styles.detailInfo}>
          <div>
            <h3>自动标签</h3>
            <div className={styles.tags}>{image.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
          </div>
          <div>
            <h3>图片溯源</h3>
            <dl className={styles.lineage}>
              <dt>来源项目</dt><dd><Link to={projectResult(image.projectId, image.id)}>{album.name} <ArrowUpRight size={13} /></Link></dd>
              <dt>生成时间</dt><dd>{formatDateTime(image.createdAt)}</dd>
              {image.width && image.height ? <><dt>尺寸</dt><dd>{image.width} × {image.height}</dd></> : null}
              {image.model ? <><dt>参考模特</dt><dd>{image.model.available
                ? <Link to={`/models?model=${image.model.id}`}>{image.model.name ?? "模特档案"} <ArrowUpRight size={13} /></Link>
                : image.model.name ?? "档案已移除"}</dd></> : null}
              {image.parentOutputId ? <><dt>上一版本</dt><dd><Link to={projectResult(image.projectId, image.parentOutputId)}>查看源图 <ArrowUpRight size={13} /></Link></dd></> : null}
            </dl>
            <details className={styles.ids}>
              <summary>生成记录</summary>
              <dl className={styles.lineage}>
                <dt>成图 ID</dt><dd>{image.id}</dd>
                <dt>分镜 ID</dt><dd>{image.storyboardItemId}</dd>
                <dt>任务 ID</dt><dd>{image.jobId}</dd>
                {image.generationBatchId ? <><dt>批次 ID</dt><dd>{image.generationBatchId}</dd></> : null}
              </dl>
            </details>
          </div>
          <div>
            <h3>{image.parentOutputId ? "原始成图素材" : "关联素材"}</h3>
            {image.inputSource === "STORYBOARD" ? <p className={styles.subtle}>历史成图 · 来自分镜引用</p> : null}
            {!image.inputs.length ? <p className={styles.subtle}>{image.inputSource === "EXECUTED" ? "本次为纯文字生图" : "暂无可追溯素材"}</p> : null}
            {image.inputs.length > 0 ? <ul className={styles.inputList}>{image.inputs.map((input) => (
              <li key={input.id}>
                {input.available && input.hash ? <div className={styles.inputImage}><GalleryPhoto hash={input.hash} original={assetPreviewUrl(input)} alt="" /></div> : <ImageOff size={17} />}
                <div>
                  {input.available ? <a href={assetPreviewUrl(input)} target="_blank" rel="noreferrer">{input.name ?? "查看素材"}</a> : <span>{input.name ?? "素材已移除"}</span>}
                  <small>{[input.role ? ROLE_LABELS[input.role] ?? input.role : null, input.available ? null : "已不可用"].filter(Boolean).join(" · ")}</small>
                </div>
              </li>
            ))}</ul> : null}
          </div>
          <a className={styles.projectLink} href={original} target="_blank" rel="noreferrer">打开原尺寸成图 <ArrowUpRight size={15} /></a>
        </div>
      </div>
    </Modal>
  );
}

function AlbumWorkspace({ album, modelId }: { album: Album; modelId?: string }) {
  const [view, setView] = useState<View>("ALL");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<GalleryImage | null>(null);
  const [product, setProduct] = useState<GarmentAsset | null>(null);
  const q = useDeferredValue(search.trim());
  const showsProducts = view === "PRODUCT";
  const query = useGalleryImages(album.projectId, { modelId, view: view === "ALL" || showsProducts ? undefined : view, q: showsProducts ? undefined : q || undefined });
  useProjectEvents(album.projectId);
  const first = query.data?.pages[0];
  const images = query.data?.pages.flatMap((page) => page.items) ?? [];
  const products = first?.productAssets ?? [];

  return (
    <section className={styles.workspace} aria-label="图集内容">
      <header className={styles.albumHeader}>
        <div>
          <div className={styles.albumMeta}>{album.category ? `${album.category} · ` : ""}{album.imageCount} 张成图</div>
          <h2>{album.name}</h2>
        </div>
        <Link to={projectResult(album.projectId)} className={styles.projectLink}><FolderOpen size={16} /> 来源项目 <ArrowUpRight size={15} /></Link>
      </header>
      <div className={styles.toolbar}>
        <div className={styles.views} role="group" aria-label="图片类型">
          {VIEWS.map(({ id, label }) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
        </div>
        {!showsProducts ? <Input aria-label="搜索图集图片" allowClear prefix={<Search size={15} />} maxLength={100} placeholder="搜索分镜或标签" value={search} onChange={(event) => setSearch(event.target.value)} className={styles.search} /> : null}
      </div>
      {query.isPending ? <Skeleton active paragraph={{ rows: 5 }} /> : null}
      {query.isError && !first ? <Alert type="error" title={errorText(query.error)} action={<Button onClick={() => void query.refetch()}>重试</Button>} /> : null}
      {first && (showsProducts ? products.length === 0 : images.length === 0) ? (
        <Empty className={styles.empty} image={Empty.PRESENTED_IMAGE_SIMPLE} description={showsProducts ? "项目还没有服装原图" : q ? "没有匹配的图片" : "这个图集还没有该类型的成图"} />
      ) : null}
      {first ? <div className={styles.imageGrid}>
        {showsProducts ? products.map((item) => (
          <button type="button" key={item.id} className={styles.imageCard} onClick={() => setProduct(item)}>
            <div className={styles.imageFrame}><GalleryPhoto original={assetPreviewUrl(item)} hash={item.hash} alt="" /><span>商品原图</span></div>
            <span className={styles.imageTitle}>{item.name}</span>
          </button>
        )) : images.map((image) => (
          <button type="button" key={image.id} className={styles.imageCard} onClick={() => setSelected(image)}>
            <div className={styles.imageFrame}><GalleryPhoto original={outputPreviewUrl(image)} hash={image.hash} alt="" /><span>{GALLERY_VIEW_LABELS[image.view]}</span></div>
            <span className={styles.imageTitle}>{image.title}</span>
            <span className={styles.imageMeta}>{image.model?.name ?? formatDateTime(image.createdAt)}<ArrowUpRight size={14} /></span>
          </button>
        ))}
      </div> : null}
      {!showsProducts && images.length > 0 ? <div className={styles.more}>
        <span>已显示 {images.length} / {first?.total} 张</span>
        {query.hasNextPage ? <Button loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchNextPageError ? "重试加载" : "加载更多"}</Button> : null}
      </div> : null}
      {selected ? <ImageDetails key={selected.id} image={selected} album={album} onClose={() => setSelected(null)} /> : null}
      {product ? <Modal open title={product.name} width={820} footer={<Link to={`/projects/${album.projectId}?view=setup`} className={styles.projectLink}>查看项目素材 <ArrowUpRight size={15} /></Link>} onCancel={() => setProduct(null)}>
        <div className={styles.detailPhoto}><GalleryPhoto key={product.id} original={assetPreviewUrl(product)} hash={product.hash} alt={product.name} full /></div>
      </Modal> : null}
    </section>
  );
}

export function GalleryPage() {
  const [params, setParams] = useSearchParams();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const modelId = params.get("model") ?? undefined;
  const modelQuery = useModels();
  const albumQuery = useGalleryAlbums(modelId);
  const albums = albumQuery.data?.items ?? [];
  const album = albums.find(({ projectId }) => projectId === params.get("album")) ?? albums[0];
  const models = modelQuery.data?.items ?? [];
  const modelOptions = models.map(({ id, name, selectedPortrait }) => ({ value: id, label: name, portrait: selectedPortrait?.url }));

  return (
    <div className={styles.page}>
      <AppTopbar current="gallery" settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen} />
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <div>
            <h1><Images size={30} aria-hidden /> 个人图库</h1>
            <p>按服装和模特查看成图，回溯每一张图的来源。</p>
          </div>
          <Link to={modelId ? `/models?model=${modelId}` : "/models"} className={styles.projectLink}><UserRound size={16} /> 模特库 <ArrowUpRight size={15} /></Link>
        </header>
        <div className={styles.layout}>
          <aside className={styles.sidebar} aria-label="图集列表">
            <label htmlFor="gallery-model" className={styles.filterLabel}><UserRound size={16} /> 按参考模特筛选</label>
            <Select id="gallery-model" aria-label="按参考模特筛选" showSearch={{ optionFilterProp: "label" }} allowClear value={modelId} placeholder="全部模特" className={styles.modelSelect}
              loading={modelQuery.isPending} options={modelOptions}
              onChange={(next) => setParams(next ? { model: next } : {})}
              optionRender={({ data }) => <span className={styles.modelOption}>{data.portrait ? <img src={data.portrait} alt="" /> : <UserRound size={18} />}{data.label}</span>} />
            {modelQuery.isError ? <p className={styles.subtle}>模特列表加载失败 <Button type="link" size="small" onClick={() => void modelQuery.refetch()}>重试</Button></p> : null}
            <div className={styles.listTitle}><h2><Shirt size={16} /> 服装图集</h2><span>{albums.length}</span></div>
            {albumQuery.isPending ? <Skeleton active title={false} paragraph={{ rows: 5 }} /> : null}
            <nav className={styles.albums} aria-label="服装图集">
              {albums.map((entry) => <Link key={entry.projectId} className={styles.albumRow} aria-current={album?.projectId === entry.projectId ? "true" : undefined}
                to={{ search: new URLSearchParams({ ...(modelId ? { model: modelId } : {}), album: entry.projectId }).toString() }}>
                <div className={styles.albumThumb}><GalleryPhoto key={entry.cover.id} original={outputPreviewUrl(entry.cover)} hash={entry.cover.hash} alt="" /></div>
                <div><strong title={entry.name}>{entry.name}</strong><small>{entry.imageCount} 张成图</small></div>
                <ChevronRight size={14} aria-hidden />
              </Link>)}
            </nav>
          </aside>
          {album ? <AlbumWorkspace key={`${album.projectId}:${modelId ?? ""}`} album={album} modelId={modelId} /> : null}
          {albumQuery.isError ? <div className={styles.workspace}><Alert type="error" title={errorText(albumQuery.error)} action={<Button onClick={() => void albumQuery.refetch()}>重试</Button>} /></div> : null}
          {!album && albumQuery.isSuccess ? <Empty className={styles.empty} image={Empty.PRESENTED_IMAGE_SIMPLE} description={modelId ? "该模特还没有关联的服装图集" : "服装项目生成图片后，图集会自动出现在这里"}>
            <Link to={modelId ? "/gallery" : "/"}>{modelId ? "查看全部图集" : "查看项目"}</Link>
          </Empty> : null}
        </div>
      </main>
    </div>
  );
}
