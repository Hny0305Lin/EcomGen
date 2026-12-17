// Forward same-origin API and file requests only to the window that owns the database.
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
  const r=e.request, url=new URL(r.url);
  if (url.origin!==location.origin || !(url.pathname.startsWith('/api/v1/')||url.pathname==='/health')) return;
  if (r.mode==='navigate' && !url.pathname.startsWith('/api/v1/files/')) return;
  e.respondWith((async()=>{
    let client=e.clientId && await self.clients.get(e.clientId);
    if (!client && url.pathname.startsWith('/api/v1/files/')) {
      if (r.headers.get('sec-fetch-site')==='cross-site') return new Response(null,{status:403});
      client=(await self.clients.matchAll({type:'window'}))[0];
    }
    if (!client) return new Response('请先打开工作台',{status:503});
    const {port1,port2}=new MessageChannel();
    const body=r.body ? await r.arrayBuffer() : undefined;
    return new Promise(resolve=>{
      const timer=setTimeout(()=>{port1.close();resolve(new Response(null,{status:504}));},120000);
      port1.onmessage=({data})=>{
        clearTimeout(timer);port1.close();
        const headers=new Headers(data.headers);
        headers.set('Cache-Control','no-store');
        headers.set('X-Content-Type-Options','nosniff');
        headers.set('Content-Security-Policy',"default-src 'none'; sandbox");
        resolve(new Response(data.body,{status:data.status,headers}));
      };
      client.postMessage({studio:true,url:r.url,method:r.method,headers:Object.fromEntries(r.headers),body},[port2]);
    });
  })());
});
