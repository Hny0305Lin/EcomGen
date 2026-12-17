import { executeJob } from '../../../worker/src/execute.ts';
import { createWorkerContext } from '../../../worker/src/context.ts';
import { VisionDerivativeCache } from '../../../worker/src/vision-cache.ts';
import { missing } from '../../../api/src/helpers.ts';
import { initializeDatabase } from './database.ts';
import { createRouter } from './router.ts';
import { EcomRepository,LocalAssetStore,SuiteCatalog,SecretBox,openDatabase } from '@ecomgen/core';
import { queueKindForJobType } from '@ecomgen/jobs';
import { PROVIDER_BASE_URL } from '@ecomgen/contracts';
import { get, set } from 'idb-keyval';

const network = self.fetch.bind(self);
self.fetch = async (input, init) => {
  const request = new Request(input,init), url = new URL(request.url);
  if (url.origin === location.origin && ['/sqlite3.wasm','/suites.bin','/resvg.wasm'].includes(url.pathname)) return network(request);
  if (!url.href.startsWith(PROVIDER_BASE_URL+'/')) throw Error('当前部署只允许透明人中转站，请使用返回 base64 图片的模型');
  const {method,headers,signal}=request;
  headers.set('x-ecomgen','studio');
  return network('/relay'+url.pathname,{method,headers,signal,redirect:'error',body:request.body ? await request.arrayBuffer() : undefined});
};

async function start() {
  await initializeDatabase();
  const database=openDatabase('/studio.sqlite'), repository=new EcomRepository(database);
  const dataDir='/studio', storage=new LocalAssetStore(dataDir), suiteCatalog=new SuiteCatalog({dataDir,repository});
  const visionCache=new VisionDerivativeCache(dataDir);
  await Promise.all([storage.initialize(),suiteCatalog.refresh(),visionCache.initialize()]);
  let key=await get('studio-master');
  if (!key) {
    key=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
    await set('studio-master', key);
  }
  const secrets=new SecretBox(key);
  const events={async publish(projectId,type,data){
    const event={id:crypto.randomUUID(),occurredAt:new Date().toISOString(),projectId,type,data};
    postMessage({event}); return event;
  }};
  const waiting=new Map(), running=new Set();
  const executionQueue={async add(kind,data){
    if (!running.has(data.jobId)) waiting.set(data.jobId,data);
    setTimeout(drain,0);
  }};
  const infra={database,repository,storage,suiteCatalog,secrets,events,executionQueue,visionCache};
  const ctx=createWorkerContext({...infra,preferInlineImages:true});
  function drain() {
    while (running.size<2 && waiting.size) {
      const data=waiting.values().next().value;
      waiting.delete(data.jobId);
      const job=repository.getJob(data.jobId);
      if (job?.status!=='QUEUED') continue;
      running.add(data.jobId);
      // executeJob records failures itself. Do not retry a billed operation on a transport error.
      executeJob(ctx,{data}).catch(()=>{}).finally(()=>{running.delete(data.jobId);drain();});
    }
  }
  async function enqueueOrMarkFailed(pending,kind) {
    for (const job of [].concat(pending)) await executionQueue.add(kind,{jobId:job.id,kind});
  }
  async function requestJobCancellation(id) {
    const job=repository.getJob(id);
    if (!job) missing('job',id);
    const cancel=waiting.delete(id)||job.status==='FAILED'||job.status==='QUEUED';
    return repository.updateJob(id,{cancelRequested:true,...(cancel?{status:'CANCELLED'}:{})})??job;
  }
  repository.recoverInterruptedJobs();
  for (const job of repository.listWaitingJobs()) await enqueueOrMarkFailed(job,queueKindForJobType(job.type));
  setInterval(()=>{for (const job of repository.listPendingSeriesJobs()) void enqueueOrMarkFailed(job,queueKindForJobType(job.type));},10000);
  for (const asset of repository.listExpiredEditReferenceAssets()) {await storage.delete(asset.storagePath);repository.deleteEditReferenceAsset(asset.id);}
  const handle=createRouter({...infra,enqueueOrMarkFailed,requestJobCancellation});
  self.onmessage=async ({data,ports})=>ports[0].postMessage(await handle(data));
  postMessage({ready:true});
}
await navigator.locks.request('studio-database',{ifAvailable:true},async lock=>{
  if (!lock) throw Error('工作台已在其他标签打开，请先关闭另一个工作台再刷新。');
  await start();
  await new Promise(()=>{});
}).catch(e=>postMessage({failure:String(e.message)}));
