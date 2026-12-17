import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

// 在内存中替换邀请码摘要，验证时既不读取试用码，也不访问真实 Provider。
const token = randomBytes(18).toString('base64url');
const digest = createHash('sha256').update(token).digest('hex');
const source = await readFile(new URL('dist/worker.mjs',import.meta.url),'utf8');
const code = source.replace(/const inviteHash="[a-f0-9]+";/, 'const inviteHash="'+digest+'";');
const {default: worker} = await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const origin = 'https://studio.example.com';
const request = (path,init) => worker.fetch(new Request(origin+path,init));
const calls = [];
globalThis.fetch = async (url,init) => {
  calls.push({url,init});
  if (url.endsWith('/models')) return Response.json({data:[{id:'gpt-image-1'}]});
  return Response.json({data:[{b64_json:'iVBORw0KGgo='}]});
};
const enter = invite => request('/enter',{ method:'POST', headers:{origin}, body:new URLSearchParams({invite}) });
const gate = await request('/');
assert.match(await gate.text(),/粘贴朋友发来的邀请码/);
const rejected = await enter('wrong');
assert.equal(rejected.status,403);
assert.match(await rejected.text(),/邀请码有误/);
assert.equal((await request('/studio.js')).status,403);
assert.equal((await request('/generate',{method:'POST',headers:{origin}})).status,403);
const entered = await enter(token);
assert.equal(entered.status,303);
const setCookie = entered.headers.get('Set-Cookie');
assert.match(setCookie,/Secure; HttpOnly; SameSite=Strict/);
const cookie = setCookie.split(';')[0];
const headers = {cookie,origin};
const studio = await request('/',{headers});
// 登入、输错后重试和退出均为浏览器原生 POST，必须保留同源 Origin。
for (const formPage of [gate, rejected, studio]) {
  assert.equal(formPage.headers.get('Referrer-Policy'), 'same-origin');
}
const page = await studio.text();
assert.ok(page.includes('https://api.toumingren.xyz/v1') && !page.includes(token));
const dom = new JSDOM(page,{url:origin,runScripts:'outside-only'});
const script = await (await request('/studio.js',{headers})).text();
dom.window.eval(script);
assert.equal(dom.window.document.getElementById('template').options.length,25);
dom.window.document.getElementById('generate').click();
assert.match(dom.window.document.getElementById('notice').textContent,/API Key/);
dom.window.close();
assert.equal((await request('/models',{method:'POST',headers})).status,401);
assert.equal((await request('/models',{method:'POST',headers:{...headers,origin:'https://other.example.com'}})).status,403);
assert.equal(calls.length,0);
const authorization = 'Bearer example-only';
const modelResponse = await request('/models',{method:'POST',headers:{...headers,authorization}});
assert.deepEqual((await modelResponse.json()).models,['gpt-image-1']);
assert.equal(calls[0].url,'https://api.toumingren.xyz/v1/models');
for (const withImage of [false,true]) {
  const body = new FormData();
  for (const [key,value] of Object.entries({model:'gpt-image-1',template:'hero-image',size:'1024x1024',text:'test',baseUrl:'https://other.example.com'})) body.set(key,value);
  if (withImage) body.set('image',new Blob(['test'],{type:'image/png'}),'item.png');
  const result = await request('/generate',{method:'POST',headers:{...headers,authorization,'Content-Length':'1024'},body});
  assert.equal(result.status,200);
  const {url,init} = calls.at(-1);
  assert.equal(url,'https://api.toumingren.xyz/v1/images/'+(withImage?'edits':'generations'));
  assert.equal(init.redirect,'manual');
  assert.equal(init.headers.Authorization,authorization);
  assert.ok(!init.headers.cookie);
  const payload = withImage ? Object.fromEntries(init.body) : JSON.parse(init.body);
  assert.ok(!payload.baseUrl && payload.prompt.includes('test'));
}
assert.match((await request('/leave',{method:'POST',headers})).headers.get('Set-Cookie'),/Max-Age=0/);
console.log('PASS invite, logout, form, 25 templates, per-request key, fixed URL, models and both generation modes');
