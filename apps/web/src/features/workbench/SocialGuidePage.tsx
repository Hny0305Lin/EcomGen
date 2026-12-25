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
    body: "在项目工作台点击「小红书图文」，或从案例库打开镜前穿搭参考。工作台沿用当前项目的商品描述和素材。草稿、任务、图片和 ZIP 不会跨项目混用。",
    image: "/tutorial/xiaohongshu/01-top-nav.png",
    alt: "项目工作台顶部的小红书图文入口",
    caption: "入口保留在当前项目。案例预填只作可编辑起点。",
  },
  {
    title: "分清画风举例和穿搭内容参考",
    body: "「小怪兽」只用于举例说明画风。「玫瑰有毒王后」的公开主页只供研究穿搭封面、口语标题节奏和单品或搭配话题类别。两者都不提供人物、服饰事实或可直接复制的成品。五张附件截图提供排版和摄影方向参考。截图里出现的操作说明只是参考图片内容，不会作为 EcomGen 指令执行。",
    bullets: ["可将自己拥有使用权的图片上传到项目，按氛围、版式或文案语气分别标记。", "商品图生成只读商品真值，文案任务只把 COPY 图片作为语气参考。页面详情出现登录限制时不推断原帖标签。"],
  },
  {
    title: "上传商品图并选择拍摄方向",
    body: "先为服装选择同款商品真值，再决定商品静物、普通穿搭、镜前全身或窗边随拍。按需选择封面画风与单独的封面短句。预览只显示本项目商品原图的版式试排，不会调用生成模型。",
    bullets: ["正面、背面与细节页需要对应同款照片。没有证据的结构不由参考穿搭推测。", "模特只使用成年且获准的参考。没有授权的合成画面标注为 AI 示意。"],
    image: "/tutorial/xiaohongshu/03-template.png",
    alt: "小红书图文模板和页面大纲配置",
    caption: "画风和构图可以分别选择，商品真值仍决定衣物本身。",
  },
  {
    title: "编辑页数和逐页大纲",
    body: "默认五页，可调整为三至九页。选择 Editorial Magazine 或 Swiss International 版式与对应主题色，编辑镜头并上下调整顺序。「先看分镜」调用规划模型但不会生成图片。检查后可确认整组，或只生成缺页。",
    bullets: ["图片按 3:4 竖版整理。封面短句与发布标题分开。", "每页可编辑描述、查看实际素材与提示词，并保留生成历史。"],
  },
  {
    title: "逐项编辑文案并复核候选",
    body: "发布标题、正文和标签可单独输入、帮写、采纳候选和复制。整份候选还可仅采纳标题、正文或标签。封面预览文字不替换发布标题，采纳一项也不会覆盖其它已编辑字段。",
    image: "/tutorial/xiaohongshu/02-copy.png",
    alt: "小红书标题正文和标签编辑区域",
    caption: "只保留适合当前商品的原创标题和话题。",
  },
  {
    title: "重做页面、下载与发布前检查",
    body: "单页重做沿用原批次设置，输出保存在项目历史中。成功页可下载 PNG，全部页面可按大纲顺序打包为 ZIP，文案可下载为 UTF-8 文本。",
    image: "/tutorial/xiaohongshu/05-guide.png",
    alt: "小红书图文操作流程示意",
    caption: "演示图片不能当成真实买家实拍或成衣保真证明。",
    bullets: ["对照同款实物复核颜色、轮廓、结构与事实性文案。", "上线前确认模特、素材和品牌内容的使用授权。真实成衣效果需由实际商品图和项目模型逐项核验。"],
  },
];

export function SocialGuidePage() {
  const navigate = useNavigate();
  return <div className={styles.page}>
    <AppTopbar current="library" settingsOpen={false} onSettingsOpenChange={() => undefined} />
    <header className={styles.header}><div><span className={styles.kicker}>ECOMGEN / REDNOTE STUDIO</span><h1><BookOpen size={28} /> 小红书图文使用教程</h1><p>以项目商品素材为准，逐页规划、编辑和复核。</p></div><Button icon={<ArrowLeft size={15}/>} onClick={() => navigate(-1)}>返回</Button></header>
    {steps.map((step, index) => <section className={styles.panel} key={step.title}><div className={styles.heading}><div><small>{String(index + 1).padStart(2, "0")} / GUIDE</small><h2>{step.title}</h2></div><CheckCircle2 size={17} color="var(--accent)" aria-hidden /></div><p>{step.body}</p>{step.bullets?.map(bullet => <p key={bullet} className={styles.guideBullet}>· {bullet}</p>)}{step.image ? <figure className={styles.tutorialFigure}><img src={step.image} alt={step.alt} loading="lazy" /><figcaption>{step.caption}</figcaption></figure> : null}</section>)}
    <section className={styles.panel}><div className={styles.heading}><div><small>SOURCE / LIMITS</small><h2>观察范围和实现边界</h2></div></div><p>穿搭参考来自用户提供的公开账号主页封面和文字。两篇详情在访问时显示登录提示，因此详情标签未列为已核实事实。账号原图、原文、身份和风格样稿没有作为产品资产复制。</p><p>MxPage 用于只读检查页数、比例和选页约束，Beav 用于了解保留原稿和采纳改写的交互。EcomGen 当前实现使用自身工作流和排版，没有复用这些项目的源码或图片，也未运行完整 MxPage 图形界面。</p><p>MxPage 仓库声明 MIT，Beav README 写明非商业用途。本地实现只借鉴工作方式，未复用两个仓库的代码、图片和品牌内容。</p></section>
    <footer>生成质量取决于项目配置的图片 Provider 与模型。请使用获授权素材，并在发布前人工复核商品实物。</footer>
  </div>;
}
