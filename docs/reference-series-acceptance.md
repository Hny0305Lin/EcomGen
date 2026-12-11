# 参考图生成电商系列图验收记录

工作台、任务编排和详情交付已用本地 Mock Provider 和 Edge 验收。测试素材是无品牌的合成深绿色服装与成人轮廓，覆盖服装和成人内衣入口。真实生图的商品保真、模特一致性和可销售质量待验收。

## 操作路径

1. 在项目工作台配置推理和生图 Provider、模型、市场、平台及提示词和文案语种。在需要同时传商品与模特的模型配置上检查「参考图上限」。该数包含商品图。对于支持多图的兼容渠道，可按实际能力填写。
2. 打开「参考图生成系列图」，拖入 3–5 张图片，或选择一张商品照与五张参考图。也可选择当前项目已有素材。核对自动建议的用途，标明同款正、背、细节及同款成人试穿。已有模特库肖像可从资产库加入项目，用作成人模特参考。异款参考只能提供用户指定的姿态、风格或版式。可选择通用成人模特。
3. 在可见部位点选两个细节并填写短标签，输入系列要求。界面给出预计上限，可勾选镜头或在提示词中明确要求删减。「生成系列图」会一次授权该批规划和可执行镜头，可关闭页面。「先查看分镜」先保存草稿，可编辑提示词和标注，再点击「确认并生成」。Provider 可计费渠道缺少统一报价契约，界面显示费用未知。原像素裁切和排版每镜生图费用为零，规划仍会调用推理模型。
4. 在「系列分镜」查看逐镜进度、待补素材或失败原因，展开「查看用图和提示词」核对实际按序发送的素材。可打开或下载已完成的图。「编辑并重做此镜」保留现有成图及历史提示词。补充商品证据后，可用项目已有素材建立新批次。
5. 勾选要交付的成图，在「打包下载」下载套图 ZIP，或在「合成长图」预览并排序，勾选「同时导出切片」。默认选中有商品原像素的详情图，按分镜顺序排列。上身或风格生成图带 AI 示意标识，需要用户明确选入。自拍、手机摄影、杂志封面另标为内容渠道候选。当前浏览器保存已审选择、排序及最近导出。

## 核实的现有链路

| 层 | 实际代码与复用 |
| --- | --- |
| 项目素材和模特资产 | `apps/api/src/routes/projects.ts` 管理项目上传和资产库拷贝。`packages/core/src/repositories/libraryRepository.ts` 将项目素材、生成图和模特肖像汇总到资产库。系列输入在项目内选图，保存实际用途和文件哈希。角色区分 `PRODUCT_TRUTH` 与仅供参考的素材。 |
| Pi Agent、模板与套图 | `packages/agent/src` 用 Pi Agent 调用已配置的推理渠道。`packages/ecom-skill` 管平台和模板指导，`packages/ecom-suite` 管套图目录。系列规划读取模板的镜头、商品占比和留白，并限制在提交已授权的镜头列表里。服装首发 11 镜。通用商品可使用类目模板和场景镜头。 |
| 分镜确认与批量任务 | `apps/api/src/routes/storyboard.ts` 沿用分镜修改、确认和批量生成。`apps/api/src/reference-series.ts` 校验和提交时留存项目设置、素材、事实、文字提示和模型能力快照。SQLite 按规划任务关联系列分镜，与同一项目的普通分镜并存。Worker 在同一事务保存分镜和子任务，再交由 BullMQ 处理。 |
| 进度、生成与恢复 | `apps/worker/src/job-reference-series.ts` 决定每镜来源、次序及阻塞原因。`apps/worker/src/job-series-generation.ts` 调用 Provider 或做本地排版，保存最终提示词、模型参数和实际素材哈希。REST 提供状态，SSE 通知浏览器重取数据，活动批次支持 REST 轮询。未知付费调用进入不可重试状态。 |
| 结果审核与交付 | `apps/web/src/features/workbench/ReferenceSeriesWorkspace.tsx` 按镜头展示结果和历史。`ResultsWorkspace.tsx` 复用人工选择、预览、排序和打包。`apps/worker/src/job-export.ts` 写入有序 ZIP、JPEG 长图、按屏边界切片、`manifest.json`。 |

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

在仓库根目录构建后，可用本机 Playwright 和 Edge 重现浏览器证据。省略浏览器脚本环境变量时，`pnpm test:e2e:mock` 仍会验证 API。下方示例使用 PowerShell。

```powershell
pnpm build:affected
$env:ECOMGEN_SERIES_EVIDENCE_DIR = Join-Path (Get-Location) 'data-e2e-series-evidence'
$env:ECOMGEN_SERIES_BROWSER_TEST = 'scripts/e2e-reference-series-browser.py'
pnpm test:e2e:mock
```

## 仍待验收

- **真实生图质量**。本次环境缺少获准计费的 Provider 和获准使用的真实商品及成人模特样例。Mock 证明工作流、素材分配、溯源、合成排版和导出可用。真实女装和成人内衣需各用一套同款真值图跑通，逐张核对色彩、印花、标识、肩带或领口、扣件、商品比例和模特一致性。还要核对上身轮廓、真实面料、细节标签的事实来源和整份详情的购买可读性。光线或风格参考冲突时，Prompt 的优先级和路由受控，模型是否准确遵循仍需实拍样例核验。
- **外部对标**。目前只有朋友对批量产图、详情页使用体验和工作流加密的转述。系统实际表现和内部实现均待证。取得获准使用的录屏、输入输出样例或公开接口文档后，可用相同素材比较操作步数、覆盖图型、商品一致性、详情可用性和单镜重做。
