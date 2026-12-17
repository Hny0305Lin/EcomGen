# EcomGen 邀请试用版

这是独立的 Cloudflare Worker。复用 EcomGen 的摄影模板、连接信息解析和固定 Provider 配置，支持 OpenAI Images 兼容的文生图、图生图和模型列表。批量分镜、分层和项目存档请使用本地工作台。

访客共用一个邀请码，每人自行填写透明人密钥。页面仅在当前标签页内存中保留密钥与最近八张生成结果。请求经 Worker 发往透明人，Worker 不存储模型密钥、图片或历史记录。邀请码通过 HTTPS 表单提交，以 HttpOnly 会话 Cookie 保存。邀请码持有者都可进入，更换需重新生成随机值、更新摘要并部署。

在仓库根目录安装依赖并构建 contracts 和 ecom-skill。用安全随机数生成器生成至少 128 位随机邀请码，编码为 16 到 64 位字母、数字、下划线或短横线，把邀请码的 SHA-256 小写十六进制摘要放入环境变量 `ECOMGEN_INVITE_HASH`。请勿把明文放入仓库或构建产物。

~~~sh
node apps/web/cloudflare/build.mjs
node apps/web/cloudflare/check.mjs
npx wrangler@4 deploy --config apps/web/cloudflare/wrangler.jsonc
~~~

构建结果为 dist/worker.mjs，亦可直接在 Cloudflare 的 Worker 编辑器中部署。自定义域名在 Worker 设置中绑定。检查脚本使用随机测试码和模拟上游，不消耗余额。
