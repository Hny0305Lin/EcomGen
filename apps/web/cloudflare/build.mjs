import {build} from 'esbuild';
import {gzipSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {readFile,writeFile,cp,rm,mkdir} from 'node:fs/promises';
import {PROVIDER_BASE_URL} from '@ecomgen/contracts';
const path = p => fileURLToPath(new URL(p,import.meta.url));
const load = p => readFile(path(p),'utf8');
const inviteHash = process.env.ECOMGEN_INVITE_HASH;
if (!/^[a-f0-9]{64}$/.test(inviteHash ?? '')) throw Error('请设置 ECOMGEN_INVITE_HASH');
const out = path('dist/assets');
await rm(out,{recursive:true,force:true});
await mkdir(out,{recursive:true});
await cp(path('../dist/'),out,{recursive:true,filter:f=>!f.endsWith('.map')});
const html = await load('../dist/index.html');
const entry = html.match(/<script type="module"[^>]* src="([^"]+)"/)[1];
// 即使启动模块未能下载，浏览器也能直接显示重试入口，无需放宽脚本策略。
const fallback = '<main style="max-width:32rem;margin:15vh auto;padding:24px;font:16px/1.7 system-ui,sans-serif">'+
  '正在启动 EcomGen…<p>若长时间没有响应，请检查网络后 <a href="/" style="color:inherit">重新加载</a>。请勿清除网站数据。</p></main>';
const page = html.replace(entry,'/bootstrap.js').replace('<div id="root"></div>', '<div id="root">'+fallback+'</div>');
if (!page.includes(fallback)) throw Error('无法添加工作台启动提示，请检查页面挂载点');
await writeFile(out+'/index.html',page);
await writeFile(out+'/bootstrap.js',(await load('bootstrap.js')).replace('@@ENTRY@@',entry));
await cp(path('bridge.js'),out+'/bridge.js');
await build({entryPoints:[path('recover/inspect.js'),path('recover/records.js')],outdir:out,format:'esm',bundle:true,
  absWorkingDir:path('./'),minify:true,target:'es2022',platform:'browser'});
await cp(fileURLToPath(import.meta.resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm')),out+'/sqlite3.wasm');
await cp(fileURLToPath(import.meta.resolve('@resvg/resvg-wasm/index_bg.wasm')),out+'/resvg.wasm');
const files = path('runtime/files.ts');
const alias = {'node:fs/promises':files,'node:fs':files,'node:os':files,'node:zlib':files,'node:url':files,
  'node:events':'events','node:path':'path-browserify','node:crypto':path('runtime/crypto.ts'),
  'better-sqlite3':path('runtime/database.ts'),archiver:files,sharp:path('runtime/images.ts'),
  bullmq:path('runtime/queue.ts'),ioredis:path('runtime/queue.ts')};
for (const p of ['agent','providers','core','jobs','ecom-suite','contracts','ecom-suite-forge','ecom-skill']) alias['@ecomgen/'+p]=path('../../../packages/'+p+'/src/index.ts');
await build({entryPoints:[path('runtime/server.ts')], outfile:out+'/runtime.js',format:'esm',bundle:true,
  absWorkingDir:path('./'),minify:true, target:'es2022',platform:'browser',alias,inject:[path('runtime/globals.ts')],
  define:{'process.env.NODE_ENV':'"production"'},logLimit:8});
const db = new DatabaseSync(path('../../../packages/ecom-suite/dist/builtin-suites.db'),{readOnly:true});
const rows = db.prepare('SELECT id,name,l1,l2,leaf,description,hash,data FROM suites ORDER BY file').all();
const hash = db.prepare("SELECT value FROM meta WHERE key='totalHash'").get().value;
const index = rows.map(({data,...entry})=>entry);
const catalog = gzipSync(JSON.stringify({index,hash,data:rows.map(r=>r.data)}));
await writeFile(out+'/suites.bin',catalog);
db.close();
const constants = { gate: await load('gate.html'), inviteHash, stylesheet:await load('style.css'), upstream:PROVIDER_BASE_URL, suiteCount:rows.length };
const bundle = Object.entries(constants).map(([name,value])=>'const '+name+'='+JSON.stringify(value)+';').join('\n')+'\n'+await load('worker.mjs');
// 独立返回检查页，避免静态资源的 SPA 回退意外启动工作台。
await writeFile(path('dist/worker.mjs'),bundle+'\nconst recoveryPage='+JSON.stringify(await load('recover/index.html'))+';\n');
console.log('EcomGen',entry,rows.length,'suites',catalog.length,'bytes');
