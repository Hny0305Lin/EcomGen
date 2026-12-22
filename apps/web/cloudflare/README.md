# EcomGen 的 Cloudflare Workers 部署

此构建使用 apps/web 的 React 工作台。Cloudflare 免费 Worker 提供邀请码校验、静态资源和固定透明人接口的流式转发。部署不需要本机 API、Redis、隧道、R2 或 Containers。模型仍由中转站按用户自己的密钥计费。

## 访客使用

在新版桌面 Chrome 或 Edge 的普通窗口中打开工作台，输入邀请码。登录页默认勾选「记住邀请码」，成功后使用 Secure、HttpOnly 的有效期 Cookie，在同一浏览器保持登录 90 天。浏览器会保存这个登录 Cookie，网页脚本不能读取它。取消勾选可改为仅当前浏览器会话有效。请勿在公用设备上勾选。清除 Cookie、达到有效期、关闭邀请码权限或更换浏览器时，按提示重新输入有效邀请码即可。进入「设置」添加 Provider，填写透明人密钥，获取并选择推理及生图模型。保存后从首页新建项目。每个浏览器配置文件同时只打开一个工作台标签页，任务完成前请保持打开。

- 若页面停在「正在启动 EcomGen…」，可直接点「重新加载」。启动脚本运行后，各阶段等待 30 秒会提示具体步骤。首页会等到项目画廊发出首个项目列表请求后再恢复后台任务。请勿清除网站数据。
- 首次浏览套图或运行需要套图的任务时才下载内置套图库。下载超过 60 秒会提示失败，可在网络恢复后重试。套图库下载期间仍可查看项目。
- 邀请码只控制站点访问。记住邀请码保存的是 90 天登录 Cookie。同一浏览器配置文件的使用者会共享访问和项目数据，请勿在公用设备上记住邀请码或保存密钥。项目数据库保存在 OPFS，文件和本机生成的加密材料保存在 IndexedDB。清除站点数据或更换浏览器无法继续访问原项目。
- 页面通过 Service Worker 将原有 API 请求传给专用 Web Worker。它使用原版路由、数据库迁移、仓库及任务执行器。事件在页面内传递，执行队列刷新后从 SQLite 恢复。已标记外部结果未知的任务不会自动重发。关闭页面期间任务不会继续运行。
- 远程调用仅允许 `https://api.toumingren.xyz/v1` 下的指定模型路径和透明人的成图下载路径。下载只允许 `https://image.toumingren.xyz/oho-images/images/<UUID>.<扩展名>` 的 PNG、JPEG 或 WebP 文件。Cloudflare 不向图片服务器转发密钥或邀请码，不跟随重定向。
- 浏览器版 OpenAI 兼容生图和带参考图的编辑优先请求 `b64_json`，也支持 Base64 data URI。如果接口仍返回成图链接，工作台会按本次响应自动取图并保存到对应任务。取图失败不会自动重发生图，请尽快到中转站生图记录保存原图。浏览器版 Seedream 分层仍需要中转站和模型支持 `b64_json`。
- 浏览器图像处理使用 OffscreenCanvas 和 resvg，输出与原生 sharp 在字体、缩放、色彩、透明像素等方面可能有差异。大图、长图与 ZIP 导出受浏览器可用内存、画布尺寸和存储配额限制。超出 Workers 免费配额时请求会失败。

## 本机数据检查

画廊或资产库为空时，请先保留网站数据。任务结束后关闭其他工作台标签页，在原电脑、原浏览器和原浏览器用户下打开同域的 `/recover/`。需要登录时输入原邀请码。复制结果仅含统计和提示，无需提供数据库或素材。反推保存到套图库，不会创建项目。项目内可点「套图 → 选择分镜」搜索模板名称。

检查页不启动工作台，不执行迁移或恢复任务。它按当前 SQLite SAH Pool 格式只读提取项目库，在内存副本上查询，并独立统计已有的 IndexedDB 文件。库被占用、存在待处理日志、超过 256 MiB 或无法读取时，未核实的数据以「—」显示。图片和模板可按类别打包，历史导出 ZIP 与分层 PSD 可逐个保存。导出包可能含项目资料和提示词，请自行保管。同一次检查中，上传图、生成图、历史导出和 PSD 使用统一的项目目录编号。下载不会重建项目或恢复已被清除的文件。升级 SQLite 或更改存储路径时需复测此页。

## 发布

在仓库根目录使用 Node 24 和 pnpm 11，安装工作区依赖。将至少 128 位安全随机邀请码编码成 16 到 64 位字母、数字、下划线或短横线。仅把邀请码的 SHA-256 小写十六进制摘要设置到 ECOMGEN_INVITE_HASH 环境变量中。不要提交邀请码、部署凭据或 dist 文件。用同源 API 路径构建前端。

~~~sh
VITE_API_BASE_URL=/api/v1 pnpm --filter '@ecomgen/web...' --filter '@ecomgen/api...' --filter '@ecomgen/worker...' run build
node apps/web/cloudflare/build.mjs
node apps/web/cloudflare/check.mjs
npx wrangler@4 deploy --config apps/web/cloudflare/wrangler.jsonc --keep-vars
~~~

构建产物包括 Worker 和 Static Assets 两部分，需要一起上传。自定义域名由 Cloudflare 控制台管理。检查脚本使用随机测试码和模拟上游，覆盖邀请、静态资源保护及模型路由。浏览器验收应另外检查项目刷新恢复、素材读写、分镜确认、生成和导出。

## 增删额外邀请码

原邀请码继续使用构建时的 `ECOMGEN_INVITE_HASH`。额外邀请码沿用相同的生成和摘要规则。用 `npx wrangler@4 secret put ECOMGEN_EXTRA_INVITE_HASHES --config apps/web/cloudflare/wrangler.jsonc`，按提示输入要保留的全部额外邀请码的 SHA-256 小写十六进制摘要，用英文逗号分隔。每次更新都会替换整份额外列表，无需重新构建。移除某个摘要后，对应邀请码和已登录的会话在下一次向 Worker 请求时失效。删除此 Secret 可停用所有额外邀请码。
