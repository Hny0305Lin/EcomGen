import { executeJob } from '../../../worker/src/execute.ts';
import { createWorkerContext } from '../../../worker/src/context.ts';
import { VisionDerivativeCache } from '../../../worker/src/vision-cache.ts';
import { missing } from '../../../api/src/helpers.ts';
import { parseSuiteAssetType } from '@ecomgen/ecom-suite';
import { createSuiteLoader, initializeDatabase } from './database.ts';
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
  postMessage({stage:'database'});
  await initializeDatabase(() => postMessage({stage:'storage'}));
  const database=openDatabase('/studio.sqlite'), repository=new EcomRepository(database);
  const dataDir='/studio', storage=new LocalAssetStore(dataDir), suiteCatalog=new SuiteCatalog({dataDir,repository});
  const visionCache=new VisionDerivativeCache(dataDir);
  const ensureSuites=createSuiteLoader(suiteCatalog);
  await Promise.all([storage.initialize(),visionCache.initialize()]);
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
  async function run(job,data) {
    // 刷新后恢复的任务可能没有经过当前页面的套图接口。
    const shot = data.kind==='generate' && !job.input.series && job.storyboardItemId &&
      repository.getStoryboardItem(job.storyboardItemId)?.assetType;
    if ((data.kind==='plan' && !job.input.referenceSeries) || data.kind==='suite_forge' || (shot && parseSuiteAssetType(shot))) {
      try { await ensureSuites(); }
      catch (error) {
        const current=repository.getJob(job.id);
        if (current?.status==='QUEUED' && !current.cancelRequested) {
          await ctx.updateJob(current,{status:'FAILED',progress:100,error:{message:error.message}});
        }
        return;
      }
    }
    // executeJob 复查取消状态并记录执行失败，不能在通信失败后重发计费请求。
    await executeJob(ctx,{data});
  }
  let active=false;
  function drain() {
    if (!active) return;
    while (running.size<2 && waiting.size) {
      const data=waiting.values().next().value;
      waiting.delete(data.jobId);
      const job=repository.getJob(data.jobId);
      if (job?.status!=='QUEUED') continue;
      running.add(data.jobId);
      run(job,data).catch(()=>{}).finally(()=>{running.delete(data.jobId);drain();});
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
  for (const asset of repository.listExpiredEditReferenceAssets()) {await storage.delete(asset.storagePath);repository.deleteEditReferenceAsset(asset.id);}
  const handle=createRouter({...infra,ensureSuites,enqueueOrMarkFailed,requestJobCancellation});
  self.onmessage=async ({data,ports})=>{
    if (ports[0]) return ports[0].postMessage(await handle(data));
    // 页面和浏览器服务都就绪后才执行队列，避免在启动报错页发起模型调用。
    if (data.activate && !active) {
      active=true;
      setInterval(()=>{for (const job of repository.listPendingSeriesJobs()) void enqueueOrMarkFailed(job,queueKindForJobType(job.type));},10000);
      drain();
    }
  };
  postMessage({ready:true});
}
void navigator.locks.request('studio-database',{ifAvailable:true},async lock=>{
  if (!lock) return postMessage({failure:'locked'});
  await start();
  await new Promise(()=>{});
}).catch(()=>postMessage({failure:'startup'}));
