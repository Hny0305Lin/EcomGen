import { registerApiRoutes } from '../../../api/src/register.ts';
import { ApiError } from '../../../api/src/errors.ts';
import { MAX_SUITE_FORGE_SOURCES, MAX_UPLOAD_FILE_BYTES } from '@ecomgen/contracts';

function json(value,status=200) { return {status,headers:{'content-type':'application/json'},body:JSON.stringify(value)}; }
async function parse(message,params,url) {
  const {method,headers,body:bytes} = message;
  const fields = [], query = Object.create(null);
  for (const [key,value] of url.searchParams) query[key] = key in query ? [].concat(query[key],value) : value;
  let body;
  if (bytes?.byteLength) {
    if (headers['content-type']?.startsWith('multipart/form-data')) {
      const form = await new Response(bytes,{headers}).formData();
      let count=0;
      for (const [fieldname,value] of form) {
        if (typeof value === 'string') fields.push({type:'field',fieldname,value});
        else {
          if (++count>MAX_SUITE_FORGE_SOURCES || value.size>MAX_UPLOAD_FILE_BYTES) throw new ApiError(413,'VALIDATION_ERROR','文件数量或大小超限');
          fields.push({type:'file',fieldname,filename:value.name,mimetype:value.type,toBuffer:async()=>Buffer.from(await value.arrayBuffer())});
        }
      }
    } else body=JSON.parse(new TextDecoder().decode(bytes));
  }
  for (const file of fields.filter(f=>f.type==='file')) file.fields=Object.fromEntries(fields.map(f=>[f.fieldname,f]));
  return {method,headers,body,query,params,parts:()=>fields,file:async()=>fields.find(p=>p.type==='file')};
}
export function createRouter(context) {
  const routes=[];
  const app = Object.fromEntries(['get','post','patch','delete'].map(method => [method,(path,...args)=>{
    const parts = path.split('/');
    routes.push({path,method:method.toUpperCase(),parts,handler:args.at(-1),rank:parts.filter(p=>p.startsWith(':')).length});
  }]));
  registerApiRoutes(app,context);
  routes.sort((a,b)=>a.rank-b.rank);
  return async message => {
    try {
      const url = new URL(message.url), parts=url.pathname.split('/').map(decodeURIComponent);
      const route=routes.find(r=>r.method===message.method && r.parts.length===parts.length && r.parts.every((p,i)=>p.startsWith(':')||p===parts[i]));
      if (!route || url.pathname==='/api/v1/events') return json({error:{message:'找不到接口'}},404);
      const params = Object.fromEntries(route.parts.flatMap((p,i)=>p.startsWith(':')?[[p.slice(1),parts[i]]]:[]));
      const request=await parse(message,params,url);
      // 只在需要查阅套图的路由等待索引，参考系列规划走独立流程。
      if (route.parts[3]==='suites' || route.path==='/api/v1/suite-forge-jobs/:jobId/commit' ||
          (route.path==='/api/v1/projects/:projectId/planning-jobs' && !request.body?.referenceSeries)) {
        try { await context.ensureSuites(); }
        catch (error) { throw new ApiError(503,'INTERNAL_ERROR',error.message); }
      }
      let status=200, sent=false, payload;
      const headers={};
      const reply = {code(n){status=n;return this;},header(k,v){headers[k]=String(v);return this;},
        type(v){return this.header('content-type',v);},send(v){sent=true;payload=v;return this;}};
      const result=await route.handler(request,reply);
      if ([204,304].includes(status)) return {status,headers};
      if (sent && headers['content-type']) return {status,headers,body:await payload};
      if (sent) return json(payload,status);
      return json(result,status);
    } catch (e) {
      const known=e instanceof ApiError;
      return json({error:{code:known?e.code:'INTERNAL_ERROR',message:known?e.message:'工作台处理失败，请检查浏览器可用存储空间和文件格式',details:known?e.details:[],requestId:crypto.randomUUID()}},known?e.statusCode:500);
    }
  };
}
