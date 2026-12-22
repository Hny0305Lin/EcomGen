import { PROVIDER_BASE_URL } from '@ecomgen/contracts';

/** 成图链接由每次生图的响应决定，下载只转交路径，不复用模型请求头。 */
export function createStudioFetch(network, origin) {
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === origin && ['/sqlite3.wasm','/suites.bin','/resvg.wasm'].includes(url.pathname)) return network(request);
    const {method,headers,signal} = request;
    if (method === 'GET' && url.origin === 'https://image.toumingren.xyz' &&
        url.pathname.startsWith('/oho-images/images/') && !url.search && !url.hash) {
      return network('/relay'+url.pathname, {method,headers:{'x-ecomgen':'studio'},signal,redirect:'error'});
    }
    if (!url.href.startsWith(PROVIDER_BASE_URL+'/')) throw Error('工作台仅支持透明人中转站的模型接口和成图链接');
    headers.set('x-ecomgen','studio');
    return network('/relay'+url.pathname,{method,headers,signal,redirect:'error',body:request.body ? await request.arrayBuffer() : undefined});
  };
}
