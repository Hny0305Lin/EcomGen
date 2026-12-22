// 只接收工作台需要的字段和路径。客户端无法指定上游地址。
const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  // no-referrer 会让浏览器原生表单 POST 的 Origin 变成 null，导致同源校验失败。
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
const json = (body, status = 200) => Response.json(body, { status, headers });
const error = (message, status) => json({ error: message }, status);

// 成图 CDN 与模型 API 分离。只接收每次返回的 UUID 文件名，不允许自选主机、查询串或重定向。
const imageRoute = /^[/]relay[/]oho-images[/]images[/]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](?:png|jpe?g|webp))$/i;

async function downloadResult(filename) {
  const result = await fetch('https://image.toumingren.xyz/oho-images/images/'+filename, {
    method:'GET', redirect:'manual', headers:{Accept:'image/png,image/jpeg,image/webp'}
  });
  const type = result.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (result.status !== 200 || !['image/png','image/jpeg','image/webp'].includes(type)) {
    await result.body?.cancel();
    return error('无法读取中转站成图，请在生图记录中核对',502);
  }
  return new Response(result.body,{headers:{...headers,'Content-Type':type}});
}

// 仅部署高熵邀请码的摘要。会话 Cookie 不包含模型密钥，退出后立即清除。
async function validInvite(value, env) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{16,64}$/.test(value)) return false;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const digest = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
  return digest === inviteHash || (env.ECOMGEN_EXTRA_INVITE_HASHES ?? '').split(/[,\s]+/).includes(digest);
}
// 检查页登录后必须直接返回检查页，避免普通工作台自动建库、迁移或恢复任务。
const inviteScreen = (failed, recovery = false) => new Response((recovery ? gate
  .replace('action="/enter"','action="/enter?next=recover"')
  .replace('商品图工作台','本机数据检查').replace('进入工作台','查看检查结果')
  .replace('套图、分镜、编辑与导出，使用你自己的透明人密钥。','请输入原邀请码。检查只在这台设备上进行，请勿清除网站数据。')
  : gate).replace('@@ERROR@@', failed ? '邀请码有误，请检查后再试。' : ''), {
  status: failed ? 403 : 200, headers:{ ...headers, 'Content-Type':'text/html; charset=utf-8' }
});

async function handle(request,env) {
  const url=new URL(request.url), path=url.pathname;
  const recovery = path === '/recover/' || path === '/recover' || path === '/recover/index.html';
  const returnToRecovery = path === '/enter' && url.searchParams.get('next') === 'recover';
  const read=request.method==='GET'||request.method==='HEAD';
  if (read && path==='/health') return json({status:'ok',runtime:'studio',suites:suiteCount});
  if (read && path==='/robots.txt') return new Response('User-agent: *\nDisallow: /', {headers});
  if (read && path==='/studio.css') return new Response(stylesheet,{headers:{...headers,'Content-Type':'text/css; charset=utf-8'}});
  if (!read && request.method!=='POST') return error('不支持的请求',405);
  if (!read && request.headers.get('Origin')!==url.origin) return error('请从工作台发起请求',403);
  if (read && ['/enter','/leave'].includes(path)) return error('请使用表单登录',405);
  if (url.pathname === '/enter' || url.pathname === '/leave') {
    let token = '';
    let remember = false;
    if (url.pathname === '/enter') {
      if (Number(request.headers.get('Content-Length')) > 512 || !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) return inviteScreen(true,returnToRecovery);
      const form = new URLSearchParams(await request.text());
      token = form.get('invite')?.trim();
      if (!await validInvite(token, env)) return inviteScreen(true,returnToRecovery);
      remember = form.get('remember') === '1';
    }
    const maxAge = token ? (remember ? '; Max-Age=7776000' : '') : '; Max-Age=0';
    return new Response(null, { status:303, headers:{ ...headers, Location:returnToRecovery ? '/recover/' : '/',
      'Set-Cookie':'__Host-studio=' + token + '; Secure; HttpOnly; SameSite=Strict; Path=/' + maxAge }});
  }
  if (!await signedIn(request, env)) return read && (recovery || path==='/'||request.headers.get('Sec-Fetch-Mode')==='navigate') ? inviteScreen(false,recovery) : error('请刷新页面，重新输入邀请码。',403);
  if (read && recovery) return new Response(recoveryPage,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
  if (path.startsWith('/relay/')) {
    if (request.headers.get('X-Ecomgen')!=='studio'||url.search) return error('不支持的请求',403);
    const image = request.method === 'GET' && imageRoute.exec(path);
    if (image) return downloadResult(image[1]);
    const endpoint=path.slice('/relay/v1'.length);
    if (!path.startsWith('/relay/v1/') || !(request.method==='GET' ? endpoint==='/models' : request.method==='POST' &&
        (/^\/(chat\/completions|responses|images\/(generations|edits|segmentation)|fal-ai\/sam-3\/image)$/.test(endpoint) ||
         /^\/models\/[\w.-]{1,128}:generateContent$/.test(endpoint)))) return error('不支持的模型接口',404);
    const forwarded=new Headers();
    for (const key of ['Authorization','Content-Type','Accept','Idempotency-Key','x-goog-api-key','x-goog-request-id']) {
      if (request.headers.has(key)) forwarded.set(key,request.headers.get(key));
    }
    if (!forwarded.has('authorization') && !forwarded.has('x-goog-api-key')) return error('请填写透明人密钥',401);
    const result=await fetch(upstream+endpoint,{method:request.method,headers:forwarded,body:request.body,redirect:'manual'});
    if (result.status>=300 && result.status<400) return error('中转站返回重定向，已停止转发',502);
    const type=result.headers.get('content-type')||'application/json';
    return new Response(result.body,{status:result.status,headers:{...headers,'Content-Type':type.includes('text/event-stream')?'text/event-stream':'application/json'}});
  }
  if (!read || path.startsWith('/api/')) return error('请在工作台中打开',404);
  const response=await env.ASSETS.fetch(request);
  const metadata=new Headers(response.headers);
  for (const [name,value] of Object.entries(headers)) metadata.set(name,value);
  if (path.startsWith('/assets/') || path.startsWith('/fonts/')) metadata.set('Cache-Control','private, max-age=86400');
  if (path==='/suites.bin' || path.endsWith('.wasm')) metadata.set('Cache-Control','private, max-age=300, must-revalidate');
  return new Response(response.body,{status:response.status,headers:metadata});
}

function signedIn(request, env) {
  const cookie = request.headers.get('Cookie') ?? '';
  return validInvite(cookie.match(/(?:^|;\s*)__Host-studio=([^;]+)/)?.[1], env);
}

export default {
  async fetch(request,env) {
    try { return await handle(request,env); }
    catch { return error('连接中断或响应异常，请先在中转站核对用量',502); }
  }
};
