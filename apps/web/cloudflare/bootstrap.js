const root = document.getElementById('root');
root.textContent='正在加载 EcomGen 工作台和套图库…';
try {
  const worker = new Worker('/runtime.js',{type:'module'});
  const listeners = new Set();
  await new Promise((resolve,reject)=>{
    worker.onerror = e => reject(Error(e.message || '无法启动工作线程'));
    worker.onmessage = ({data}) => {
      if (data.ready) resolve();
      if (data.failure) reject(Error(data.failure));
      if (data.event) for (const listener of listeners) listener.notify(data.event);
    };
  });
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
  navigator.serviceWorker.addEventListener('message',({data,ports})=>{
    if (data?.studio && ports.length) worker.postMessage(data,[ports[0]]);
  });
  await navigator.serviceWorker.register('/bridge.js',{updateViaCache:'none'});
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
  await import('@@ENTRY@@');
} catch(e) {
  root.textContent='EcomGen 启动失败。请使用新版 Chrome 或 Edge，在普通窗口允许网站存储后刷新。 '+e.message;
}
