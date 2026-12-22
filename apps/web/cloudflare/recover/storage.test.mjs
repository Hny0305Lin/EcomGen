import {Blob as NodeBlob} from 'node:buffer';
import {unzipSync,zipSync} from 'fflate';
import {afterEach, expect, it, vi} from 'vitest';
import {archive, existingFiles, groupOf, originalSuffix, projectNumbers, report, splitPacks} from './storage.js';

afterEach(()=>vi.unstubAllGlobals());
const empty = {state:'ok',active:0,archived:0,upload:0,generated:0,jobs:0,suites:[],drafts:[],paths:[]};

it('无图片库时不会调用 open 建库，权限异常也不会降级为零条', async ()=>{
  const open = vi.fn();
  expect(await existingFiles({databases:async()=>[],open})).toBeNull();
  await expect(existingFiles({databases:async()=>{throw Error();},open})).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
  expect(report(empty,null).numbers['项目上传图']).toBeUndefined();
  for (const state of ['unreadable','busy','large','timeout']) {
    const result=report({state},[]);
    expect(result.numbers['活跃项目']).toBeUndefined();
    expect(result.tips.join('')).not.toContain('没找到旧项目');
  }
});

it('区分已归档、缺图、未关联图片和工坊模板，复制内容不含文件名与模板正文',()=>{
  const rows = [{group:'assets',size:10,key:'/studio/assets/private'}, {group:'suite-forge',size:12,key:'/studio/suite-forge/private'}];
  const result = report({...empty,archived:1,upload:1,paths:['assets/missing'],suites:['private']},rows);
  expect(result.numbers).toMatchObject({'活跃项目':0,'已归档项目':1,'工坊源图':1,'已保存模板':1,'项目上传图':1});
  expect(result.tips.join('')).toMatch(/已归档.*1 个项目图片路径.*1 个项目图片文件.*单独保存/);
  expect(JSON.stringify(result)).not.toMatch(/private|assets\/missing/);
  expect(report({state:'absent'},rows).lead).toContain('找到了项目图片');
});

it('只剩历史 ZIP 和 PSD 时能看到独立备份，统计不暴露路径或项目名称',async()=>{
  const zip = new NodeBlob([zipSync({'manifest.json':new TextEncoder().encode('{"name":"private"}')})]);
  const psd = new NodeBlob(['8BPS\x00\x01']);
  const rows = ['/studio/exports/private/finished.zip','/studio/layers/private/task/image.psd'].map(key=>({key,group:groupOf(key),size:10}));
  expect(groupOf('/studio/tmp/task.zip')).toBeUndefined();
  expect(groupOf('/studio/exports/private/unfinished.bin')).toBeUndefined();
  expect(groupOf('/studio/layers/private/task/image.png')).toBe('other');
  expect(await originalSuffix(zip,rows[0].group)).toBe('zip');
  expect(await originalSuffix(psd,rows[1].group)).toBe('psd');
  expect(await originalSuffix(psd,rows[0].group)).toBe('bin');
  expect(await originalSuffix(new NodeBlob(['invalid']),rows[1].group)).toBe('bin');
  for(const record of [empty,{state:'absent'},{state:'busy'}]) {
    const result=report(record,rows);
    expect(result.numbers).toMatchObject({'历史导出 ZIP':1,'分层 PSD':1,'含文件的项目目录':1,'项目生成图':0});
    expect(result.tips.join('')).toContain('历史导出 ZIP');
    expect(JSON.stringify(result)).not.toMatch(/private|finished|没找到旧项目/);
    if(record.state!=='busy') expect(result.lead).toContain('历史导出文件');
  }
});

it('上传图与生成图缺失不同项目时，下载使用同一份项目目录编号',()=>{
  const rows = ['/studio/assets/A/a.png','/studio/assets/B/b.png','/studio/outputs/B/c.png','/studio/exports/B/out.zip','/studio/layers/B/task/s.psd','/studio/suite-forge/D/d.png'].map(key=>({key,group:groupOf(key),size:10}));
  const projects = projectNumbers(rows);
  expect(projects.size).toBe(2);
  expect(projects.get('B')).toBe(2);
  const uploaded=splitPacks(rows.slice(0,2),projects);
  const generated=splitPacks(rows.slice(2,3),projects);
  expect(uploaded[0].items[1].base).toBe('group-2/assets-2');
  expect(generated[0].items[0].base).toBe('group-2/outputs-1');
});

it('跳过空文件，按大小和文件数分包',()=>{
  const rows = [0,96*1024*1024,...Array(501).fill(1)].map(size=>({size,group:'assets'}));
  expect(splitPacks(rows).map(p=>p.items.length)).toEqual([1,500,1]);
});

it('解压后原图和模板逐字节相同，失效的文件不阻断其他下载',async()=>{
  vi.stubGlobal('Blob',NodeBlob);
  const png = Uint8Array.from([137,80,78,71,13,10,26,10,0,1,2,255]);
  const payload = '{"name":"测试模板"}';
  const blob = new Blob([payload]);
  const db={transaction:(store,mode)=>{
    if(store!=='files'||mode!=='readonly') throw Error();
    const tx={objectStore:()=>({get:key=>({result:key.endsWith('missing')?undefined:new Blob([png])})})};
    queueMicrotask(()=>tx.oncomplete());
    return tx;
  }};
  const [{items}] = splitPacks([{group:'assets',key:'/studio/assets/private/../bad.exe',size:png.length},
    {group:'assets',key:'/studio/assets/private/missing',size:4},{group:'suites',size:blob.size,blob}]);
  const {file,unknown,skipped}=await archive(db,items);
  expect({unknown,skipped}).toEqual({unknown:0,skipped:1});
  const entries=unzipSync(new Uint8Array(await file.arrayBuffer()));
  expect(Object.keys(entries)).toEqual(['group-1/assets-1.png','suites-3.suite.json']);
  expect(entries['group-1/assets-1.png']).toEqual(png);
  expect(new TextDecoder().decode(entries['suites-3.suite.json'])).toBe(payload);
  await expect(archive(db,[items[1]])).rejects.toThrow();
});
