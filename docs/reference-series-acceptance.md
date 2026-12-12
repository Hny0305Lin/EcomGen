# 参考图生成电商系列图验收记录

工作台、任务编排和详情交付已用本地 Mock Provider 和 Edge 验收。测试素材是无品牌的合成深绿色服装与成人轮廓，覆盖服装和成人内衣入口。2026-12-11 补充了一次真实 Provider 验收，使用虚拟模特定妆照生成三张系列图。人物皮肤纹理和跨镜外观较自然，仍能看出轻微生成感。商品输入是合成线稿，生成裙装在镜头间出现轮廓漂移，因此真实商品保真和可销售质量仍需真实商品照验收。

当前版本已移除该功能的工作台页面、视图入口和浏览器交互脚本。参考系列 API、Agent、Worker 和 Mock API E2E 流程仍保留。下文中的页面截图和交互步骤是 2026-12-12 之前的历史验收记录。

分镜数量按项目现有配置处理：原需求列出 11 项但描述为 12 项，配置中已有第 12 项「细节说明二」并予以保留；新增「眼罩或手机遮脸风」后，服装默认范围共 13 项。

## 核实的现有链路

| 层 | 实际代码与复用 |
| --- | --- |
| 项目素材和模特资产 | `apps/api/src/routes/projects.ts` 管理项目上传和资产库拷贝。`packages/core/src/repositories/libraryRepository.ts` 将项目素材、生成图和模特肖像汇总到资产库。系列输入在项目内选图，保存实际用途和文件哈希。角色区分 `PRODUCT_TRUTH` 与仅供参考的素材。 |
| Pi Agent、模板与套图 | `packages/agent/src` 用 Pi Agent 调用已配置的推理渠道。`packages/ecom-skill` 管平台和模板指导，`packages/ecom-suite` 管套图目录。系列规划读取模板的镜头、商品占比和留白，并限制在提交已授权的镜头列表里。服装默认范围包含原有 12 个配置分镜和新增的遮脸自拍镜头。通用商品可使用类目模板和场景镜头。 |
| 分镜确认与批量任务 | `apps/api/src/routes/storyboard.ts` 沿用分镜修改、确认和批量生成。`apps/api/src/reference-series.ts` 校验和提交时留存项目设置、素材、事实、文字提示和模型能力快照。SQLite 按规划任务关联系列分镜，与同一项目的普通分镜并存。Worker 在同一事务保存分镜和子任务，再交由 BullMQ 处理。 |
| 进度、生成与恢复 | `apps/worker/src/job-reference-series.ts` 决定每镜来源、次序及阻塞原因。`apps/worker/src/job-series-generation.ts` 调用 Provider 或做本地排版，保存最终提示词、模型参数和实际素材哈希。REST 提供状态，SSE 通知浏览器重取数据，活动批次支持 REST 轮询。未知付费调用进入不可重试状态。 |
| 结果审核与交付 | 通用 `ResultsWorkspace.tsx` 提供人工选择、预览、排序和打包。`apps/worker/src/job-export.ts` 写入有序 ZIP、JPEG 长图、按屏边界切片、`manifest.json`。系列专属工作台已移除。 |

已检查女装套图 `1092` 的正面上身、背身、引线和局部微距，及成人内衣套图 `0016`、`1080` 的上身、后背、贴合、面料及结构屏。可复用这些镜头的用途与取景。具体套图里写有样例商品的立领、分区、肩带走向、背扣、下围或支撑表现，有些还带防护、规格或卖点占位。直接沿用这些商品描述可能造成错配。系列预设采用同类视角及构图，配合本批商品照片和项目事实。确定性标注只接受可见结构名称或项目已核实的原文，并优先拦截项目禁用宣称。照片清晰度和标签是否准确仍由用户核对。

## 验收与证据

本地证据位于 [`data-e2e-series-evidence`](../data-e2e-series-evidence/)。生成图片和 ZIP 由仓库忽略规则保留在本机。

| 验收项 | 结果与证据 |
| --- | --- |
| 五图一次生成 | Edge 实际上传同款正背、细节、成人试穿和异款风格五图，填写约定提示词并提交。11 个独立分镜均有产物。结果显示逐镜用图和最终提示词。六张商品证据图使用来源像素，五张由 Mock 图像 Provider 返回，包含 AI 示意标识。见 [输入](../data-e2e-series-evidence/01-workbench-input.png)、[结果](../data-e2e-series-evidence/03-workbench-results.png)、[带标识示意图](../data-e2e-series-evidence/browser-ai-half.png) 和 [11 图套图](../data-e2e-series-evidence/mock-series.zip)。 |
| 精简和先审后出 | 「只生成商品正面，背景浅灰」得到一个 `DRAFT` 分镜。确认后提交，只生成一张。API Mock E2E 自动断言。 |
| 三图缺证据和单图模型 | 正面原像素镜头继续。背面、微距及两处细节分别显示待补原因。半身同时需要商品和同款试穿，单图模型被拦截。正面只有同款正面原图，异款素材以风格角色进入可接收多图的镜头，提示词限定为光线、气氛和色调。见 [API 证据](../data-e2e-series-evidence/mock-api-evidence.json) 中的 `blocked`、`firstShots` 和 `firstOutputs`。 |
| 商品照加五参考 | 一镜保留商品及成人模特参考，按优先顺序接收其余参考，最多四张非商品参考，并提示超限。Mock Provider 抽查收到的图片字节及顺序，与实际用图和 Prompt 指代相符。见 [API 证据](../data-e2e-series-evidence/mock-api-evidence.json) 中的 `fiveReferences` 和 `providerCalls`。 |
| 关页、断线与恢复 | 规划未完成即关闭页面，从批次链接重新进入并阻断 SSE。REST 在浏览器显示部分已完成及单图下载，随后收齐 11 镜。恢复 SSE 后收到 `connected` 与重做产生的 `output.created`。见 [规划时截图](../data-e2e-series-evidence/02-background-planning.png) 和 [浏览器证据](../data-e2e-series-evidence/mock-browser-evidence.json)。 |
| 去重、部分失败与计费状态 | 并发重复提交返回同一规划任务。单镜模拟拒绝及重做成功，原图和历史提示词保留。模拟连接断开和网关 502，任务锁定为结果未知。另在请求进行时强制重启 Worker，进行中的请求锁定，已排队的另一张恢复完成，原有成功图仍在。Mock 确认 502 和强制重启各只收到一次外部请求。见 [API 证据](../data-e2e-series-evidence/mock-api-evidence.json) 中的 `redoOutputs`、`unknownCharge`、`gatewayFailure` 和 `workerRestart`。 |
| 详情审核、顺序及下载 | Edge 下载一张商品正面、重做一镜并检查历史与审核选项。将背面上移后导出整包。重新打开页面后核对预览与 ZIP manifest 中的六屏全部同序。见 [导出顺序](../data-e2e-series-evidence/04-browser-export-order.png)、[单图](../data-e2e-series-evidence/browser-single-front.png) 和 [长图及切片 ZIP](../data-e2e-series-evidence/browser-detail.zip)。 |
| 详情逐屏和文字 | 逐屏检查 390px 宽呈现的正背、材质微距、两处不同细节和结构屏。检查合成样例深绿色、后背开口和扣件、前片标记、两处引线及中文标签。导出为 750px 宽长图及六张按屏边界切片。出图后修改结构标签并重做的测试保留旧输出，并验证新图和新标注快照。见 [手机宽度长图](../data-e2e-series-evidence/05-mobile-long-image.png)、[手机宽度切片](../data-e2e-series-evidence/06-mobile-slices.png) 和 [API 证据](../data-e2e-series-evidence/mock-api-evidence.json) 的 `newStructure`。 |

`pnpm build:affected` 通过，Vite 报大包警告。`pnpm verify-contracts` 通过，21 项契约测试通过，Redocly 保留既有 `/patterns` POST 405 缺少 2xx 响应警告。`pnpm test:e2e:mock` 通过，覆盖现有任务链和系列 API。Edge 脚本访问同一隔离环境中的生产构建。`pnpm test:affected` 中现有图片编辑画布的六项 multipart 用例失败。对当前改动前的 `HEAD` 单独运行同一测试文件，同样的六项失败，Node/Undici 报请求的 Content-Type 不是 multipart。另单独运行 Worker 测试，93 项通过。Windows 本地通过中文排版检查，Compose 运行镜像已加入中文字体，本机 Docker 命令不可用，容器构建待验证。见 [受影响范围](../data-e2e-series-evidence/verify-affected.log)、[Worker](../data-e2e-series-evidence/verify-worker.log) 和 [改动前基线](../data-e2e-series-evidence/verify-head-web-baseline.log)。

浏览器交互脚本随系列工作台一并移除。当前 `pnpm test:e2e:mock` 继续通过 Mock Provider 验证 API、Agent 与 Worker 系列链路，不需要浏览器环境变量。

```powershell
pnpm build:affected
pnpm test:e2e:mock
```

## 仍待验收

- **真实商品保真与可销售质量**。本次真实 Provider 验收验证了虚拟模特定妆照作为人物身份参考的链路。需要使用真实商品照逐张核对色彩、印花、标识、肩带或领口、扣件、商品比例和模特一致性，也要核对上身轮廓、真实面料、细节标签的事实来源和整份详情的购买可读性。光线或风格参考冲突时，Prompt 的优先级和路由受控，模型是否准确遵循仍需真实商品样例核验。

## 2026-12-11 人物真实感与功能联动验收补充

### 改进与联动

- 没有 MODEL 或 TRY_ON 人物参考时，系列规划为本批次生成一条固定的成年模特外观描述，并复用到每个上身分镜。上身图 Prompt 加入真实商业摄影、自然肤质、轻微面部不对称、合理姿态、手部结构、接触阴影和衣料褶皱约束，同时限制磨皮、蜡感和 3D 渲染倾向。
- 工作台可从模特库选择已生成的虚拟模特定妆照，复制为本批次的 MODEL 输入。没有真人脸数据时可先按文字设定创建虚拟模特，再以该定妆照作为后续镜头的视觉锚点。本次模特记录 `hasReferenceFace=false`。
- 工作台可选择套图工坊已保存的套图。系统把风格锁、配色、背景、布光和相关镜头构图提示加入规划要求，并继续以当前项目商品素材作为商品事实来源。入口也可直接跳转套图工坊进行套图反推。
- 本地已有 `packages/ecom-suite-forge` 套图反推流程和 `packages/ecom-skill/src/model-cast.ts` 定妆照编译器。本次联动沿用现有能力，未增加外部 Skill 运行时依赖。

### 公开 Skill 参考

2026-12-11 检索 skills.sh 后，选取以下工作流作为设计参考。安装量和安全审查状态是检索时的目录快照，后续可能变化。

| Skill | 可借鉴内容 | 在 EcomGen 中的对应 |
| --- | --- | --- |
| [ecommerce-image-skills](https://www.skills.sh/xianyu110/ecommerce-image-skills) | 该目录列出 12 个电商图技能，覆盖套图编排、模特上身、多角度和详情长图，目录总安装量为 1.5K。套图技能强调先锁定商品身份，再把身份约束用于每个分镜。 | 当前系列工作流的商品真值素材和逐镜商品保护规则；套图工坊与本批次商品素材联动。 |
| [Runware character-consistency](https://runware.ai/skills) | 以重复人物参考图保持跨场景身份一致，并将场景、姿势和风格作为变化维度。该技能通过 Runware 的模型目录执行，作为流程设计参考。 | 模特库虚拟定妆照以 MODEL 角色加入系列任务，保持人物身份参考。 |
| [image-style-prompt-reverse-engineer](https://www.skills.sh/caph-dev/image-style-prompt-reverse-engineer/image-style-prompt-reverse-engineer) | 从参考图提炼构图、色彩、布光、材质和氛围，同时移除原图人物身份、品牌和具体商品。目录页显示 18 次安装，仓库 2 个 Stars，目录列出的安全审查为 Pass。 | 套图工坊把图片反推为可复用视觉模板，系列生成时只继承风格和构图，不继承原套图商品事实。 |

参考项以方法对照为主。电商套图技能页面的自动安全审查包含 `Gen Agent Trust Hub Fail` 和 `FailSocket Warn` 状态，当前实现复用仓库内已有流程，不直接将该目录接入运行时。

### 验收结果

| 验收项 | 结果与证据 |
| --- | --- |
| 人物提示词与身份锚点 | 使用 `hasReferenceFace=false` 的虚拟模特。先生成一张模特定妆照，再以该 MODEL 定妆照和同款商品正面图生成半身、全身和手机摄影风三张图。真实生成模型为 `gpt-image-2.6-sunburst`。图片位于 [`data-e2e-series-real`](../data-e2e-series-real/)，分别是 [定妆照](../data-e2e-series-real/model-portrait.png)、[半身](../data-e2e-series-real/half.png)、[全身](../data-e2e-series-real/full.png) 和 [手机摄影风](../data-e2e-series-real/phone.png)。 |
| 人物观感 | 三张图的脸部保留自然纹理，人物外观整体接近，仍可察觉轻微 AI 生成感。该结果说明可在无真人脸数据时使用合成定妆照提供身份参考，不能据此认定不同商品类别和 Provider 都达到商业摄影质量。 |
| 商品保真限制 | 商品测试输入是合成线稿。生成结果的裙装轮廓在镜头间漂移，未将这次结果作为商品保真通过。后续需使用真实商品照片验收版型、颜色、细节和品牌信息。 |
| 浏览器 Mock E2E | Playwright + Edge 验收通过，覆盖素材上传、规划中关闭页面后重进、SSE 中断时的 REST 轮询、逐镜素材和提示词查看、单图下载和重做、历史保留、导出排序及长图下载。截图和 JSON 证据位于 [`data-e2e-series-acceptance-2026-12-11`](../data-e2e-series-acceptance-2026-12-11/)。 |
| 命令行验证 | `pnpm build:affected` 通过。`pnpm test:e2e:mock` 通过。`pnpm test:affected` 有 6 项 `EditImageWorkspace.test.tsx` multipart 用例失败，与改动前基线相同；其余 179 项通过，Web 测试文件为 35/36 通过。Vite 仍报告既有的大 JavaScript chunk 警告。 |

真实图片调用按用户授权最多四张执行，本次正好生成四张。浏览器和 API Mock 验收使用隔离测试数据，不额外调用真实生图 Provider。

## 2026-12-12 更新模特脸后的 11 镜实图验收

项目「验收参考系列-虚拟模特真实感-2026-12-11」在模特库参考脸更新后建立新系列批次 `d697fd87-3d8e-4cbc-a5af-4ea4fc25814d`。新参考是模特库虚拟定妆照的六视图 PNG，1536×1024，计划输入中人物角色为 `MODEL`。旧批次 `d5b9e1db-274d-4b93-90ed-0731bbab5b55` 保留不变。

### 批次完成与交付

| 核验项 | 结果与证据 |
| --- | --- |
| 11 镜规划 | `PLAN` 任务 `SUCCEEDED`，按用户列出的 11 个镜头各生成一个分镜。 |
| 11 张图像任务 | 11/11 个 `GENERATE` 子任务 `SUCCEEDED`，11 个分镜均为 `GENERATED`，输出文件均可读取。正面、背面、微距、细节和结构镜头的 `execution` 均为 `GENERATE`，没有使用原图裁切作为最终成图。 |
| 人物参考 | 新模特定妆照为 6 视图，1536×1024。半身、全身、买家自拍、手机摄影、封面与场景图使用同一 MODEL 素材身份锚点。跨镜发型、肤色和整体五官观感相近，真人摄影质感有所改善，近看仍有 AI 面孔的平滑感。 |
| 商品正背与细节 | 正背图由生图模型绘制在展示人台上。它们展示了对应朝向，但人台、发箍、颈饰、袖口饰物和部分结构为模型生成画面的一部分。正面与输入商品照片的配件呈现方式不完全一致。结构标注图准确呈现了系带和下摆走线方向，但 AI 重绘后存在形状与比例漂移。 |
| AI 示意标识 | AI 生图结果按应用现有约定在底部带有 `AI GENERATED ILLUSTRATION` 标识条。标识由 Worker 在 Provider 返回图像后追加，不是参考图拼贴或模型原生文字。 |
| 工作台交付状态 | 浏览器系列工作台显示「11 张成图 · 11 个分镜」，所有卡片显示「AI 生图」。全部 11 张已选入逐张导出。 |
| ZIP 交付校验 | 导出 ZIP 含 manifest.json 和 11 张 PNG。manifest 中 11 个 output ID 与新批次完全匹配，每张图片 SHA-256 均和 manifest 一致。 |

### 文件

- [11 镜总览](../data-e2e-series-updated-face-2026-12-12/overview.png)
- [新 6 视图模特参考](../data-e2e-series-updated-face-2026-12-12/model-reference-6view.png)
- [11 张逐张导出 ZIP](../data-e2e-series-updated-face-2026-12-12/验收参考系列-更新脸-11镜成图.zip)
- [11 镜、六视图参考、总览和清单验收包](../data-e2e-series-updated-face-2026-12-12/reference-series-updated-face-qa.zip)
- [QA 文件夹说明和逐镜清单](../data-e2e-series-updated-face-2026-12-12/README.md)
- [机器可读批次与输出清单](../data-e2e-series-updated-face-2026-12-12/metadata.json)

成图用于确认新版模特参考和 11 镜链路已贯通。由于正背服装及配件细节仍会被生图模型重绘，本次没有将商品结构保真判为通过，正式销售使用前仍需逐图人工核对。
