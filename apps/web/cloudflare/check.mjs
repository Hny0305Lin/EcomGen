import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PROVIDER_BASE_URL } from '@ecomgen/contracts';
import { createWorkerContext } from '../../worker/dist/context.js';
import { createStudioFetch } from './runtime/relay.mjs';
import Database, { createSuiteLoader } from './runtime/database.ts';

// 在内存中替换邀请码摘要，验证时既不读取试用码，也不访问真实 Provider。
const token = randomBytes(18).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const source = await readFile(new URL('dist/worker.mjs',import.meta.url),'utf8');
const code = source.replace(/const inviteHash="[a-f0-9]+";/, 'const inviteHash="'+digest(token)+'";');
const origin = 'https://studio.example.com';
const env = {ASSETS:{fetch:()=>new Response('workbench')}};
const request = (path,init) => worker.fetch(new Request(origin+path,init),env);
const calls = [];
let mockResponse = () => Response.json({data:[{b64_json:'iVBORw0KGgo='}]});
globalThis.fetch = async (url,init) => {
  calls.push({url,init});
  if (url.endsWith('/models')) return Response.json({data:[{id:'gpt-image-1'}]});
  return mockResponse(url,init);
};
// 固定 Worker 的上游为模拟服务，工作台的 fetch 则走真实的同源转发逻辑。
const {default: worker} = await import('data:text/javascript;base64,'+Buffer.from('const fetch=globalThis.fetch;\n'+code).toString('base64'));
const enter = (invite, remember = true) => request('/enter',{ method:'POST', headers:{origin}, body:new URLSearchParams({invite,...(remember ? {remember:'1'} : {})}) });
const gate = await request('/');
const gateHtml = await gate.text();
assert.match(gateHtml,/粘贴朋友发来的邀请码/);
assert.match(gateHtml,/name="remember"[^>]*checked/);
const rejected = await enter('wrong');
const recoveryGate = await request('/recover/');
assert.ok((await recoveryGate.text()).includes('action="/enter?next=recover"'));
const checkLogin = (invite, next) => request('/enter?next='+next,{method:'POST',headers:{origin},body:new URLSearchParams({invite})});
assert.match(await (await checkLogin('wrong','recover')).text(),/本机数据检查/);
assert.equal((await checkLogin(token,'recover')).headers.get('location'),'/recover/');
assert.equal((await checkLogin(token,'other')).headers.get('location'),'/');
assert.equal((await request('/records.js')).status,403);
assert.equal(rejected.status,403);
assert.match(await rejected.text(),/邀请码有误/);
assert.equal((await request('/runtime.js')).status,403);
const extra = [randomBytes(18).toString('base64url'), randomBytes(18).toString('base64url')];
env.ECOMGEN_EXTRA_INVITE_HASHES = extra.map(digest).join(',');
assert.equal((await enter(randomBytes(18).toString('base64url'))).status,403);
for (const invite of extra) {
  const login = await enter(invite);
  assert.equal(login.status,303);
  assert.match(login.headers.get('Set-Cookie'),/Max-Age=7776000/);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await request('/runtime.js',{headers:{cookie}})).status,200);
}
const entered = await enter(token);
assert.equal(entered.status,303);
const setCookie=entered.headers.get('Set-Cookie');
assert.match(setCookie,/Secure; HttpOnly; SameSite=Strict/);
assert.match(setCookie,/Max-Age=7776000/);
const headers={origin,cookie:setCookie.split(';')[0],authorization:'Bearer test-key','x-ecomgen':'studio'};
assert.equal(await (await request('/',{headers})).text(),'workbench');
for (const path of ['/recover/','/recover','/recover/index.html']) {
  const checked = await request(path,{headers:{...headers,'Sec-Fetch-Mode':'navigate'}});
  assert.equal(checked.status,200);
  const page = await checked.text();
  assert.match(page,/src="\/inspect\.js"/);
  assert.doesNotMatch(page,/bootstrap.js/);
  assert.ok(page.includes("connect-src 'none'"));
}
assert.equal((await request('/inspect.js')).status,403);
delete env.ECOMGEN_EXTRA_INVITE_HASHES;
assert.equal((await enter(extra[0])).status,403);
assert.equal((await request('/runtime.js',{headers:{cookie:'__Host-studio='+extra[0]}})).status,403);
assert.equal((await request('/runtime.js',{headers})).status,200);
assert.equal((await request('/api/v1/projects',{headers})).status,404);
const sessionOnly = await enter(token,false);
assert.equal(sessionOnly.status,303);
assert.match(sessionOnly.headers.get('Set-Cookie'),/Secure; HttpOnly; SameSite=Strict; Path=\/$/);
assert.doesNotMatch(sessionOnly.headers.get('Set-Cookie'),/Max-Age=/);
assert.match((await request('/leave',{method:'POST',headers})).headers.get('Set-Cookie'),/Max-Age=0/);
assert.equal((await request('/runtime.js',{headers:{cookie:''}})).status,403);
assert.equal((await request('/relay/v1/models',{headers:{...headers,cookie:''}})).status,403);
assert.equal((await request('/relay/v1/images/edits',{method:'POST',headers:{...headers,origin:'https://other.example'}})).status,403);
assert.equal((await request('/relay/v1/unrecognized',{method:'POST',headers})).status,404);
assert.equal(calls.length,0);
for (const path of ['models','images/generations','images/edits','chat/completions','responses','models/gemini-test:generateContent']) {
  const response=await request('/relay/v1/'+path,{headers,method:path==='models'?'GET':'POST'});
  assert.equal(response.status,200);
  const {url,init}=calls.at(-1);
  assert.equal(url,'https://api.toumingren.xyz/v1/'+path);
  assert.equal(init.redirect,'manual');
  assert.equal(init.headers.get('authorization'),headers.authorization);
  assert.equal(init.headers.has('cookie'),false);
}
globalThis.fetch = createStudioFetch((path,init) => {
  const forwarded = new Headers(init.headers);
  forwarded.set('origin',origin);
  forwarded.set('cookie',headers.cookie);
  return request(path,{...init,headers:forwarded});
},origin);
const cdn = 'https://image.toumingren.xyz/oho-images/images/';
const resultUrl = () => cdn+randomUUID()+'.png';
const route = '/relay'+new URL(resultUrl()).pathname;
calls.length = 0;
assert.equal((await request(route,{headers:{...headers,cookie:''}})).status,403);
assert.equal((await request(route+'?extra=1',{headers})).status,403);
assert.equal((await request(route,{headers,method:'POST'})).status,404);
assert.equal((await request('/relay/oho-images/images/invalid.png',{headers})).status,404);
assert.equal((await request(route+'.html',{headers})).status,404);
await assert.rejects(fetch(resultUrl().replace('image.toumingren.xyz','other.example')));
await assert.rejects(fetch(resultUrl()+'?extra=1'));
assert.equal(calls.length,0);

const model = {id:'gpt-image-2.6-sunburst',imageApiKind:'openai_images'};
const ctx = createWorkerContext({preferInlineImages:true,secrets:{decrypt:()=> 'test-key'}});
const generator = ctx.imageGeneratorFor({baseUrl:PROVIDER_BASE_URL,encryptedApiKey:'test'},model);
const png = Buffer.from('89504e470d0a1a0a','hex');
const reference = {data:png,mimeType:'image/png',filename:'ref.png'};
const generate = (prompt,edit) => generator.generate({model:model.id,prompt,images:edit?[reference]:undefined});
const results = new Map();
const posts = [];
const expected = Array.from({length:7},()=>Buffer.concat([png,randomBytes(16)]));
const pending = [];
mockResponse = async (url,init) => {
  if (init.method==='GET') return new Response(results.get(url),{headers:{'content-type':'image/png'}});
  const body = new Response(init.body,{headers:init.headers});
  const edit = url.endsWith('/images/edits');
  const fields = edit ? Object.fromEntries(await body.formData()) : await body.json();
  const index = Number(fields.prompt);
  posts.push({index,edit,format:fields.response_format});
  if (index===expected.length) return Response.json({data:[{b64_json:png.toString('base64')}]});
  const link = resultUrl();
  results.set(link,expected[index]);
  return new Promise(resolve=>{
    pending[index] = () => resolve(Response.json({data:[{url:link}]}));
    // 逆序释放同时发起的生图请求，验证以每次响应中的地址取图。
    if (posts.length===expected.length) for (const release of pending.reverse()) release();
  });
};
const images = await Promise.all(expected.map((_,i)=>generate(String(i),i%2===1)));
assert.equal(results.size,expected.length);
assert.deepEqual(images.map(image=>image.image),expected);
const downloads = calls.filter(({init})=>init.method==='GET');
assert.deepEqual(downloads.map(call=>call.url).sort(),[...results.keys()].sort());
for (const {init} of downloads) {
  assert.equal(init.redirect,'manual');
  assert.deepEqual([...new Headers(init.headers).keys()],['accept']);
}
assert.deepEqual((await generate(String(expected.length),true)).image,png);
assert.equal(calls.length,expected.length*2+1);
for (const {index,edit,format} of posts) {
  assert.equal(edit,index%2===1);
  assert.equal(format,'b64_json');
}
for (const fail of [()=>Response.redirect('https://other.example/'),()=>new Response('html',{headers:{'content-type':'text/html'}}),
  ()=>new Response('bad',{headers:{'content-type':'image/png'}}),()=>new Response(null,{status:410})]) {
  calls.length=0;
  mockResponse = (_,init) => init.method==='POST' ? Response.json({data:[{url:resultUrl()}]}) : fail();
  await assert.rejects(generate('stand',false),/下载失败.*重复计费/);
  assert.deepEqual(calls.map(({init})=>init.method),['POST','GET']);
}
assert.match((await request('/leave',{method:'POST',headers})).headers.get('Set-Cookie'),/Max-Age=0/);
console.log('PASS remembered 90-day invite, unchecked session-only login, logout, invite, protected assets, models, agent, inline image, 7 random UUID images and failed downloads without regeneration');


// 首次访问可以失败。后续并发重试必须共享下载，且只在真实索引可读后才算成功。
let suiteDownloads=0, index;
const ensureSuites=createSuiteLoader({refresh(){
  const db=new Database('suites',{readonly:true});
  index=db.prepare('SELECT id, name FROM suites').all();
  const row=db.prepare('SELECT data FROM suites WHERE id = ?').get(index[0].id);
  assert.equal(JSON.parse(row.data).id,index[0].id);
}});
globalThis.fetch=async (path,{signal})=>{
  assert.equal(path,'/suites.bin');
  assert.ok(signal instanceof AbortSignal);
  if (++suiteDownloads===1) return new Response(null,{status:503});
  if (suiteDownloads===2) return new Response(null,{status:403});
  return new Response(await readFile(new URL('dist/assets/suites.bin',import.meta.url)));
};
assert.equal(suiteDownloads,0);
await assert.rejects(ensureSuites(),/套图库加载失败/);
await assert.rejects(ensureSuites(),/邀请码/);
await Promise.all([ensureSuites(),ensureSuites()]);
await ensureSuites();
assert.equal(suiteDownloads,3);
assert.ok(index.length>0);
console.log('PASS suite catalog retry, concurrent loading and lookup:',index.length);
