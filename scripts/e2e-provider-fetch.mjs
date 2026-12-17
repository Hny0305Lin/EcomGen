// 仅由 mock E2E 子进程预加载。生产代码不提供地址覆盖开关，测试请求只发送到本机。
import { PROVIDER_BASE_URL } from "../packages/contracts/dist/index.js";

const local = new URL("http://127.0.0.1:" + process.env.ECOMGEN_MOCK_PORT);
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.href !== PROVIDER_BASE_URL && !url.href.startsWith(PROVIDER_BASE_URL + "/")) {
    throw new Error("Mock E2E 收到非固定地址的请求");
  }
  const target = local.origin + url.pathname + url.search;
  return originalFetch(input instanceof Request ? new Request(target, input) : target, init);
};
