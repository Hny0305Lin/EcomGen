// 只接收工作台需要的字段和路径。客户端无法指定上游地址。
const headers = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  // no-referrer 会让浏览器原生表单 POST 的 Origin 变成 null，导致同源校验失败。
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src blob: data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};
const json = (body, status = 200) => Response.json(body, { status, headers });
const error = (message, status) => json({ error: message }, status);
const MAX_FILE = 8 * 1024 * 1024;

// 仅部署高熵邀请码的摘要。会话 Cookie 不包含模型密钥，退出后立即清除。
async function validInvite(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{16,64}$/.test(value)) return false;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('') === inviteHash;
}
const inviteScreen = failed => new Response(gate.replace('@@ERROR@@', failed ? '邀请码有误，请检查后再试。' : ''), {
  status: failed ? 403 : 200, headers:{ ...headers, 'Content-Type':'text/html; charset=utf-8' }
});

async function handle(request) {
  const url = new URL(request.url);
  if (request.method === 'GET' || request.method === 'HEAD') {
    if (url.pathname === '/health') return json({ok:true, templates:templates.length});
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /', { headers });
    if (url.pathname === '/studio.css') return new Response(stylesheet, {headers:{ ...headers, 'Content-Type':'text/css; charset=utf-8' }});
    const asset = { '/': [index, 'text/html'], '/studio.js': [script, 'text/javascript'] }[url.pathname];
    if (!asset) return error('找不到该页面', 404);
    if (!await signedIn(request)) return url.pathname === '/' ? inviteScreen(false) : error('需要邀请码',403);
    return new Response(request.method === 'HEAD' ? null : asset[0], {headers:{...headers,'Content-Type':asset[1] + '; charset=utf-8'}});
  }
  if (request.method !== 'POST') return error('不支持的请求', 405);
  if (request.headers.get('Origin') !== url.origin) return error('请从工作台发起请求', 403);
  if (url.pathname === '/enter' || url.pathname === '/leave') {
    let token = '';
    if (url.pathname === '/enter') {
      if (Number(request.headers.get('Content-Length')) > 512 || !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) return inviteScreen(true);
      token = new URLSearchParams(await request.text()).get('invite')?.trim();
      if (!await validInvite(token)) return inviteScreen(true);
    }
    return new Response(null, { status:303, headers:{ ...headers, Location:'/',
      'Set-Cookie':'__Host-studio=' + token + '; Secure; HttpOnly; SameSite=Strict; Path=/' + (token ? '' : '; Max-Age=0') }});
  }
  if (!['/generate','/models'].includes(url.pathname)) return error('不支持的请求', 405);
  if (!await signedIn(request)) return error('请刷新页面，重新输入邀请码。',403);
  const authorization = request.headers.get('Authorization') ?? '';
  if (!/^Bearer [\w.\-]{8,512}$/.test(authorization)) return error('请填写有效的透明人密钥', 401);
  const init = { headers: { Authorization: authorization }, redirect: 'manual' };
  let endpoint = '/models';
  if (url.pathname === '/generate') {
    const length = Number(request.headers.get('Content-Length'));
    if (!length || length > MAX_FILE + 65536) return error('请上传 8 MB 以内的图片', 413);
    const form = await request.formData().catch(() => null);
    const model = form?.get('model');
    const template = templates.find(t => t.id === form?.get('template'));
    const size = form?.get('size');
    const text = form?.get('text');
    const image = form?.get('image');
    if (!template || typeof model !== 'string' || !/^[\w./:-]{1,100}$/.test(model) ||
        !['1024x1024','1024x1536','1536x1024'].includes(size) || typeof text !== 'string' || text.length > 2000 || (!text.trim() && !image)) {
      return error('请检查商品描述、模型、模板和尺寸', 400);
    }
    const prompt = [template.name, template.style, 'Preserve the product design, shape, materials and branding. Do not invent product features, text, performance claims or prices.', text].join('\n');
    const fields = { model, prompt, size };
    if (!/^gpt-image/i.test(model)) fields.response_format = 'b64_json';
    init.method = 'POST';
    if (image) {
      if (typeof image === 'string' || !image.size || image.size > MAX_FILE || !['image/png','image/jpeg','image/webp'].includes(image.type)) return error('请选择 PNG、JPG 或 WebP 图片',400);
      const body = new FormData();
      for (const [key, value] of Object.entries(fields)) body.set(key,value);
      body.set('image',image,'product.' + image.type.split('/')[1]);
      init.body = body;
      endpoint = '/images/edits';
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify({ ...fields, n:1 });
      endpoint = '/images/generations';
    }
  }
  // 避免重发计费请求或跟随重定向转发 Authorization。
  const response = await fetch(upstream + endpoint, init);
  if (!response.ok) {
    const message = {400:'模型不支持当前参数，请检查模型和画幅',401:'密钥无效，请重新填写',402:'余额不足',403:'当前密钥无权使用此模型',429:'用量已达限制，请稍后再试'}[response.status];
    return error(message ?? '透明人中转站未完成请求，请先核对用量记录（HTTP ' + response.status + '）', response.status >= 400 ? response.status : 502);
  }
  const result = await response.json();
  if (endpoint === '/models') {
    if (!Array.isArray(result?.data)) return error('未能读取模型列表',502);
    return json({ models:result.data.map(item=>item?.id).filter(id => typeof id === 'string' && /^[\w./:-]{1,100}$/.test(id)) });
  }
  const item = result?.data?.[0];
  if (typeof item?.b64_json === 'string' && item.b64_json) return json({image:item.b64_json});
  if (typeof item?.url === 'string' && /^https:\/\//i.test(item.url)) return json({link:item.url});
  return error('未返回图片，请先在中转站核对任务和用量',502);
}

function signedIn(request) {
  const cookie = request.headers.get('Cookie') ?? '';
  return validInvite(cookie.match(/(?:^|;\s*)__Host-studio=([^;]+)/)?.[1]);
}

export default {
  async fetch(request) {
    try { return await handle(request); }
    catch { return error('连接中断或响应异常，请先在中转站核对用量',502); }
  }
};
