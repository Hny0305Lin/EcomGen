import {archive,existingFiles,labels,listFiles,originals,originalSuffix,projectNumbers,readFile,report,splitPacks} from './storage.js';

const el = id => document.getElementById(id);
el('again').onclick = () => location.reload();

function checkRecords() {
  return new Promise(resolve=>{
    const worker = new Worker('/records.js',{type:'module'});
    const finish = result => { clearTimeout(timer); worker.terminate(); resolve(result); };
    const timer = setTimeout(()=>finish({state:'timeout'}),30000);
    worker.onerror = () => finish({state:'unreadable'});
    worker.onmessage = event => finish(event.data);
  });
}

function saveFile(file,name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  el('note').textContent = '已请求下载 '+name+'，请到浏览器下载记录中确认。';
}

function addDownloads(db,records,files) {
  const rows = files ? [...files] : [];
  for (const group of ['suites','drafts']) {
    for (const payload of records[group] ?? []) {
      const blob = new Blob([payload],{type:'application/json'});
      rows.push({group,size:blob.size,blob});
    }
  }
  const downloads = el('downloads');
  const projects = projectNumbers(rows);
  // 历史成品包含项目内容，保留在本机，由用户逐个选择是否下载。
  for (const [group,label] of Object.entries(originals)) {
    const items = rows.filter(row=>row.group===group && row.size);
    for (const [index,row] of items.entries()) {
      const button = document.createElement('button');
      const project = projects.get(row.key.split('/')[3]);
      const size = row.size<1048576 ? Math.ceil(row.size/1024)+' KB' : (row.size/1048576).toFixed(1)+' MB';
      button.textContent = '下载'+label+' '+(index+1)+'（组 '+project+' · '+size+'）';
      button.onclick = async () => {
        button.disabled=true;
        try {
          const file = await readFile(db,row);
          const suffix = await originalSuffix(file,group);
          saveFile(file,'EcomGen-group-'+project+'-'+group+'-'+(index+1)+'.'+suffix);
          if (suffix==='bin') el('note').textContent += '文件头异常，已用 .bin 保留原始内容。';
        } catch { el('note').textContent = '这个文件暂时无法读取。请保留网站数据，先保存其他文件。'; }
        finally { button.disabled=false; }
      };
      downloads.append(button);
    }
  }
  for (const [group,label] of Object.entries(labels)) {
    const packs = splitPacks(rows.filter(row=>row.group===group),projects);
    for (const [index,pack] of packs.entries()) {
      const button = document.createElement('button');
      button.textContent = '下载'+label+(packs.length>1 ? ' '+(index+1)+'/'+packs.length : '')+'（'+pack.items.length+'）';
      button.onclick = async () => {
        for (const child of downloads.children) child.disabled=true;
        el('note').textContent = '正在本机打包，请稍候…';
        try {
          const {file,unknown,skipped} = await archive(db,pack.items);
          saveFile(file,'EcomGen-'+label+'-'+(index+1)+'.zip');
          el('note').textContent +=
            (skipped ? '本包有 '+skipped+' 个文件读取失败，已跳过。请保留网站数据。' : '')+
            (unknown ? '有 '+unknown+' 个文件的格式无法识别，已用 .bin 保留原始内容。' : '')+
            (group==='suites' || group==='drafts' ? '将解压出的 .suite.json 内容粘贴到项目的「套图 → 选择分镜 → 导入」中即可复用。' : '');
        } catch {
          el('note').textContent = '本包未完成，请保持浏览器打开，重新检查后再试，切勿清除网站数据。';
        } finally {
          for (const child of downloads.children) child.disabled=false;
        }
      };
      downloads.append(button);
    }
  }
  el('backup').hidden = !downloads.childElementCount;
}

async function start() {
  const inspection = checkRecords().catch(()=>({state:'unreadable'}));
  let db, files, timer;
  try {
    // 素材存储被占用或无响应时，仍然展示独立的项目检查结果。
    const scan = existingFiles(indexedDB).then(async handle=>({db:handle,files:await listFiles(handle)}));
    const timeout = new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error()),30000);});
    ({db,files} = await Promise.race([scan,timeout]));
  } catch { files = null; } finally { clearTimeout(timer); }
  const records = await inspection;
  const {lead,numbers,tips} = report(records,files);
  el('lead').textContent = lead;
  el('details').textContent = '请勿清除网站数据。「—」表示未能核实。文件数按非空文件统计，可能含重复项，目录数不代表可恢复的项目数。';
  el('tip').textContent = tips.join(' ');
  const lines = ['EcomGen 本机检查',lead];
  for (const [label,value] of Object.entries(numbers)) {
    const term = document.createElement('dt'), data = document.createElement('dd'), pair = document.createElement('div');
    term.textContent = label;
    data.textContent = value ?? '—';
    pair.append(term,data);
    el('counts').append(pair);
    lines.push(label+' '+data.textContent);
  }
  el('counts').removeAttribute('style');
  el('counts').hidden=false;
  el('copy').hidden=false;
  el('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText([...lines,...tips].join('\n'));
      el('copy').textContent = '已复制，可直接粘贴';
    } catch { el('copy').textContent = '无法复制，请截图上方数字'; }
  };
  addDownloads(db,records,files);
}
start().catch(()=>{
  el('lead').textContent='检查未完成';
  el('details').textContent='请关闭其他工作台标签页后重试，不要清除网站数据。';
});
