const root = document.getElementById('root');
const panel = document.createElement('main');
panel.style.cssText='max-width:32rem;margin:15vh auto;padding:24px;font:16px/1.7 system-ui,sans-serif';
const message = document.createElement('p');
message.setAttribute('role','status');
panel.append(message);
root.replaceChildren();
root.before(panel);
root.hidden=true;

const stages = {
  worker:['加载工作台组件','请检查网络连接，使用新版 Chrome 或 Edge 重新加载。'],
  database:['加载数据库组件','请检查网络连接后重新加载。'],
  storage:['打开本地项目','请确认已允许网站存储，磁盘空间充足，并关闭其他工作台标签页。'],
  bridge:['连接浏览器服务','请检查网络连接，在新版 Chrome 或 Edge 普通窗口中允许网站存储后重试。'],
  app:['打开工作台界面','请检查网络连接后重新加载。'],
  home:['加载项目画廊','请检查网络连接后重新加载。'],
};
let stage, timer, worker;
function showStage(name) {
  stage=name;
  message.textContent='正在'+stages[name][0]+'…';
}
function showError(reason) {
  const [label,advice]=stages[stage];
  message.textContent=reason==='locked' ? '工作台已在其他标签页打开。请先关闭另一个工作台，再重新加载。'
    : label+(reason==='timeout'?'超时。':'失败。')+advice;
  message.setAttribute('role','alert');
  const note=document.createElement('p');
  note.textContent='项目保存在当前浏览器中，请勿清除网站数据。';
  const retry=document.createElement('button');
  retry.type='button';
  retry.textContent='重新加载';
  retry.style.cssText='margin-top:16px;padding:8px 18px;border:0;border-radius:8px;background:#edece6;color:#151515;cursor:pointer;font:inherit';
  retry.onclick=()=>location.reload();
  panel.append(note,retry);
}

async function connectBridge() {
  const service=navigator.serviceWorker;
  await service.register('/bridge.js',{updateViaCache:'none'});
  await service.ready;
  if (!service.controller) await new Promise(resolve=>service.addEventListener('controllerchange',resolve,{once:true}));
}

showStage('worker');
try {
  if (!navigator.serviceWorker || !navigator.locks || !navigator.storage?.getDirectory) {
    showStage('bridge');
    throw Error('unsupported');
  }
  worker = new Worker('/runtime.js',{type:'module'});
  const listeners = new Set();
  let fail;
  const failure=new Promise((_,reject)=>{fail=reject;});
  function begin(name) {
    showStage(name);
    clearTimeout(timer);
    timer=setTimeout(()=>fail(Error('timeout')),30000);
  }
  begin('worker');
  const ready=new Promise(resolve=>{
    worker.onerror=worker.onmessageerror=()=>fail(Error('worker'));
    worker.onmessage=({data})=>{
      if (data.stage) begin(data.stage);
      if (data.failure) fail(Error(data.failure));
      if (data.ready) resolve();
      if (data.event) for (const listener of listeners) listener.notify(data.event);
    };
  });
  await Promise.race([ready,failure]);
  begin('bridge');
  await Promise.race([connectBridge(),failure]);
  window.EventSource = class extends EventTarget {
    constructor(url) {
      super();
      this.projectId = new URL(url,location.href).searchParams.get('projectId');
      listeners.add(this);
      queueMicrotask(()=>this.dispatchEvent(new Event('open')));
    }
    notify(event) {
      if (event.projectId===this.projectId) this.dispatchEvent(new MessageEvent(event.type,{data:JSON.stringify(event),lastEventId:event.id}));
    }
    close(){listeners.delete(this);}
  };
  // React 入口完成时首页分包还在下载。首个项目请求经过桥接，才表示画廊已挂载。
  let homeReady;
  const home=new Promise(resolve=>{homeReady=resolve;});
  function forward({data,ports}) {
    if (!data?.studio || !ports.length) return;
    worker.postMessage(data,[ports[0]]);
    if (homeReady && data.method==='GET' && new URL(data.url).pathname==='/api/v1/projects') {
      homeReady();
      homeReady=undefined;
    }
  }
  function preloadFailed() { fail(Error('preload')); }
  navigator.serviceWorker.addEventListener('message',forward);
  window.addEventListener('vite:preloadError',preloadFailed);
  try {
    begin('app');
    await Promise.race([import('@@ENTRY@@'),failure]);
    if (location.pathname==='/') {
      begin('home');
      await Promise.race([home,failure]);
    }
    worker.postMessage({activate:true});
    panel.remove();
    root.hidden=false;
  } catch (error) {
    navigator.serviceWorker.removeEventListener('message',forward);
    throw error;
  } finally {
    window.removeEventListener('vite:preloadError',preloadFailed);
  }
} catch (error) {
  worker?.terminate();
  // 动态导入无法取消，超时后移除挂载点，防止迟到的界面接管失败页。
  root.remove();
  showError(error.message);
} finally {
  clearTimeout(timer);
}
