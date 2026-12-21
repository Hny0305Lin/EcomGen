import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import Database, { createSuiteLoader } from './runtime/database.ts';

// 在内存中替换邀请码摘要，验证时既不读取试用码，也不访问真实 Provider。
const token = randomBytes(18).toString('base64url');
const digest = createHash('sha256').update(token).digest('hex');
const source = await readFile(new URL('dist/worker.mjs',import.meta.url),'utf8');
const code = source.replace(/const inviteHash="[a-f0-9]+";/, 'const inviteHash="'+digest+'";');
const {default: worker} = await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const origin = 'https://studio.example.com';
const request = (path,init) => worker.fetch(new Request(origin+path,init),{ASSETS:{fetch:()=>new Response('workbench')}});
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
assert.equal((await request('/runtime.js')).status,403);
const entered = await enter(token);
assert.equal(entered.status,303);
const setCookie=entered.headers.get('Set-Cookie');
assert.match(setCookie,/Secure; HttpOnly; SameSite=Strict/);
const headers={origin,cookie:setCookie.split(';')[0],authorization:'Bearer test-key','x-ecomgen':'studio'};
assert.equal(await (await request('/',{headers})).text(),'workbench');
assert.equal((await request('/api/v1/projects',{headers})).status,404);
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
assert.match((await request('/leave',{method:'POST',headers})).headers.get('Set-Cookie'),/Max-Age=0/);
console.log('PASS invite, protected assets, origin, fixed relay, models, images, agent, logout');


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
