import { Button } from "antd";
import { ArrowLeft, BookOpen, CheckCircle2 } from "lucide-react";
import { useNavigate } from "react-router";
import { AppTopbar } from "../../components/AppTopbar";
import styles from "./socialStudio.module.css";

type GuideStep = {
  title: string;
  body: string;
  image?: string;
  alt?: string;
  caption?: string;
  bullets?: string[];
};

const steps: GuideStep[] = [
  {
    title: "从当前项目进入",
    body: "在项目工作台顶部，点击「SKU 图裂变」旁边的「小红书图文」。系统会留在当前项目上下文中，自动读取项目名称、商品描述和已有素材角色，并提示「已自动帮您填写」。",
    image: "/tutorial/xiaohongshu/01-top-nav.png",
    alt: "项目工作台顶部的小红书图文入口",
    caption: "入口位于 SKU 图裂变旁边。点击后会打开当前项目的小红书图文工作台。",
  },
  {
    title: "标记商品真值和参考图",
    body: "商品原图选择 PRODUCT_TRUTH · 商品真值。颜色、轮廓、标识、结构和已看见的面料只能从这里确认。镜前姿态、场景、版式和文案语气参考图分别标记为对应角色。冲突时以商品真值图为准。",
    bullets: ["没有背面、领口、扣件、肩带或缝线证据时，页面会提示待补素材。", "用户提供的真实模特图必须有使用授权。没有授权时，生成的人像只标记为 AI 示意。"],
  },
  {
    title: "选择版式并编辑 5 页大纲",
    body: "默认是 5 页、3:4 竖版，支持 3–9 页。选择 Editorial Magazine 或 Swiss International，再选择受限预设主题。逐行切换封面、镜前全身、等身上身、构图、搭配和细节页，并用上下箭头调整顺序。",
    image: "/tutorial/xiaohongshu/03-template.png",
    alt: "小红书图文模板和页面大纲配置",
    caption: "每一页只承载一个想法。封面保持清楚钩子，正文页保留足够留白。",
  },
  {
    title: "编辑文案，随时用 AI 帮写",
    body: "标题、正文和 Tag 都可以直接编辑并分别复制。输入框右下角的「AI 帮写」会沿用当前项目事实和素材角色，只改写对应字段。图文计划和每页描述也有独立的 AI 帮写按钮。提交前仍需人工核对事实。",
    image: "/tutorial/xiaohongshu/02-copy.png",
    alt: "小红书标题正文和 Tag 编辑区域",
    caption: "标题、正文、Tag 分开保存，支持逐项复制或下载文案文本。",
  },
  {
    title: "检查逐页状态，必要时单页重做",
    body: "页面卡片会显示占位、进行中、成功、失败和待补素材状态，并列出实际使用的素材来源。编辑页面描述后点击「单页重做」，只会重新提交这一页，其他成功页和历史版本保留。展开「最终提示词与素材输入」可以复核本页生成依据。",
    image: "/tutorial/xiaohongshu/04-ai-write.png",
    alt: "AI 帮写按钮和页面编辑示意",
    caption: "单页重做保留旧输出，适合只调整一页的构图、文案或素材角色。",
  },
  {
    title: "下载、导出和发布前核对",
    body: "成功页可以单独下载 PNG，也可以提交现有导出队列生成整套 ZIP。标题、正文和 Tag 可下载为 UTF-8 文本。发布前请逐项对照商品真值图检查颜色、领型、袖型、图案、扣件、肩带、缝线、背面、面料和所有事实性文案。",
    image: "/tutorial/xiaohongshu/05-guide.png",
    alt: "小红书图文完整操作流程参考",
    caption: "导出结果会保留 AI 示意或案例演示提示，不能当作真实买家实拍。",
    bullets: ["真实 Provider 未验证时，图片质量和商品保真度都需要人工复核。", "缺少证据就补拍对应部位，不要从参考服装猜测商品结构或功能。"],
  },
];

export function SocialGuidePage() {
  const navigate = useNavigate();
  return <div className={styles.page}>
    <AppTopbar current="library" settingsOpen={false} onSettingsOpenChange={() => undefined} />
    <header className={styles.header}><div><span className={styles.kicker}>ECOMGEN / REDNOTE STUDIO</span><h1><BookOpen size={28} /> 小红书图文使用教程</h1><p>从项目素材到可检查、可编辑、可导出的图文套组。下面按真实操作顺序配有截图。</p></div><Button icon={<ArrowLeft size={15}/>} onClick={() => navigate(-1)}>返回</Button></header>
    {steps.map((step, index) => <section className={styles.panel} key={step.title}><div className={styles.heading}><div><small>{String(index + 1).padStart(2, "0")} / GUIDE</small><h2>{step.title}</h2></div><CheckCircle2 size={17} color="var(--accent)" aria-hidden /></div><p>{step.body}</p>{step.bullets?.map(bullet => <p key={bullet} className={styles.guideBullet}>· {bullet}</p>)}{step.image ? <figure className={styles.tutorialFigure}><img src={step.image} alt={step.alt} loading="lazy" /><figcaption>{step.caption}</figcaption></figure> : null}</section>)}
    <section className={styles.panel}><div className={styles.heading}><div><small>LICENSE / SOURCES</small><h2>研究来源和使用边界</h2></div></div><p>工作流参考 RedInk 公开项目 9e2c62fb1236d4bc07d977418452519dc4340930 的分步大纲、文案、逐页重做和历史体验，没有复用代码、资产、品牌或文案模板。其 CC BY-NC-SA 4.0 对商业产品和 SaaS 集成要求另行授权，当前未取得。</p><p>视觉方向参考 guizang-social-card-skill 64d02d435fb092d3b403455a875e842fc8f29b8b。该仓库声明 AGPL-3.0，EcomGen 仅做研究和规则核对，不分发其代码、模板、字体或资产。任何继续复用上游代码或模板的方案都需要先完成法务审阅和明确授权。</p></section>
    <footer>示例内容仅供演示。图像生成质量取决于项目配置的 Provider 与模型，真实 Provider 未验证的结果需人工对照商品真值图审核。</footer>
  </div>;
}
