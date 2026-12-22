import {Zip,ZipPassThrough} from 'fflate';

/** 先枚举已有库，拒绝建库、升级和写事务。只检查工作台的素材目录。 */
export async function existingFiles(factory) {
  const name = 'ecomgen-files';
  if (!(await factory.databases()).some(db => db.name === name)) return null;
  return new Promise((resolve,reject) => {
    const req = factory.open(name);
    req.onupgradeneeded = () => req.transaction.abort();
    req.onerror = req.onblocked = () => reject(Error());
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) { db.close(); reject(Error()); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export const labels = {
  assets:'项目上传图', outputs:'项目生成图', 'suite-forge':'工坊源图', thumbs:'缩略图',
  other:'其他图像', suites:'已保存模板', drafts:'其他反推结果',
};

// 导出包和分层文件可能是项目仅存的副本。只匹配工作台写入的目录，不扫描临时文件和密钥。
export const originals = {exports:'历史导出 ZIP',psd:'分层 PSD'};
export function groupOf(key) {
  if (typeof key !== 'string') return;
  if (/^\/studio\/exports\/[^/]+\/[^/]+\.zip$/i.test(key)) return 'exports';
  if (/^\/studio\/layers\/[^/]+\/[^/]+\/[^/]+\.psd$/i.test(key)) return 'psd';
  const group = key.match(/^\/studio\/(assets|outputs|suite-forge|thumbs|models|patterns|print-packs|layers|drafts|edits)\/.+/)?.[1];
  if (group && Object.hasOwn(labels,group)) return group;
  if (group && /\.(png|jpe?g|avif|webp|bmp|gif)$/i.test(key)) return 'other';
}

/** 游标只取 Blob 引用和大小。检查阶段不解码原图，也不读取凭据库。 */
export function listFiles(db) {
  if (!db) return [];
  return new Promise((resolve,reject) => {
    const rows = [];
    const tx = db.transaction('files','readonly');
    tx.onabort = () => reject(Error());
    tx.oncomplete = () => resolve(rows);
    const req = tx.objectStore('files').openCursor(IDBKeyRange.bound('/studio/','/studio0',false,true));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const group = groupOf(cursor.key);
      if (group) {
        const value = cursor.value;
        const size = value instanceof Blob ? value.size : 0;
        rows.push({group,key:cursor.key,size});
      }
      cursor.continue();
    };
  });
}

/** 在下载时重新取文件，避免一次将所有图像载入内存。 */
export function readFile(db,row) {
  if (row.blob) return row.blob;
  return new Promise((resolve,reject) => {
    const tx = db.transaction('files','readonly');
    const req = tx.objectStore('files').get(row.key);
    tx.onabort = () => reject(Error());
    tx.oncomplete = () => {
      const file = req.result;
      if (file instanceof Blob && file.size && file.size === row.size) resolve(file);
      else reject(Error());
    };
  });
}

/** 导出包与 PSD 可能很大，仅读文件头，不解压或再压缩。格式不匹配时保留原始字节。 */
export async function originalSuffix(file,group) {
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0,6).arrayBuffer()));
  if (group==='exports' && head.startsWith('PK\x03\x04')) return 'zip';
  if (group==='psd' && head==='8BPS\x00\x01') return 'psd';
  return 'bin';
}

/** 不信任文件名的扩展名，不把原始路径或用户命名写进压缩包。 */
export async function photoType(file) {
  const b = new Uint8Array(await file.slice(0,16).arrayBuffer());
  const signature = String.fromCharCode(...b);
  if (signature.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (signature.startsWith('\xff\xd8\xff')) return 'jpg';
  if (signature.startsWith('RIFF') && signature.slice(8,12) === 'WEBP') return 'webp';
  if (/^GIF8[79]a/.test(signature)) return 'gif';
  if (signature.startsWith('BM')) return 'bmp';
  if (signature.slice(4,12) === 'ftypavif') return 'avif';
  if (/^ftyp(heic|heix|mif1)/.test(signature.slice(4))) return 'heic';
  return 'bin';
}

/** 同一项目的上传图、生成图、导出 ZIP 和 PSD 沿用同一匿名编号，便于找回后整理。 */
export function projectNumbers(rows) {
  const projects = new Map();
  for (const row of rows) {
    if (!row.size || !['assets','outputs','exports','psd'].includes(row.group)) continue;
    const id = row.key?.split('/')[3];
    if (id && !projects.has(id)) projects.set(id,projects.size+1);
  }
  return projects;
}

/** 总量大时按组分包，文件夹编号保持同一项目或同一次反推的图片相邻。 */
export function splitPacks(rows,projects = new Map()) {
  const packs = [], folders = new Map();
  let pack;
  for (const row of rows) {
    if (!row.size) continue;
    if (!pack || pack.size+row.size>96*1024*1024 || pack.items.length>=500) {
      pack = {items:[],size:0};
      packs.push(pack);
    }
    const folder = row.key?.split('/').slice(2,4).join('/');
    if (!folders.has(folder)) folders.set(folder,folders.size+1);
    const project = ['assets','outputs'].includes(row.group) && projects.get(row.key?.split('/')[3]);
    const prefix = row.blob || row.group === 'thumbs' ? '' : 'group-'+(project || folders.get(folder))+'/';
    pack.items.push({...row,base:prefix+row.group+'-'+(pack.items.length+1)});
    pack.size += row.size;
  }
  return packs;
}

/** 先完整读出单个文件再放入 ZIP，某张图失效时仍能保存同包里的其他图片。 */
export async function archive(db, items) {
  const chunks = [];
  let unknown = 0, skipped = 0;
  const zip = new Zip((error,chunk)=>{
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const row of items) {
    let bytes, suffix;
    try {
      const file = await readFile(db,row);
      suffix = row.blob ? 'suite.json' : await photoType(file);
      bytes = new Uint8Array(await file.arrayBuffer());
      if (!bytes.length || bytes.length !== row.size) throw Error();
    } catch { skipped++; continue; }
    if (suffix === 'bin') unknown++;
    const entry = new ZipPassThrough(row.base+'.'+suffix);
    zip.add(entry);
    entry.push(bytes,true);
  }
  if (skipped === items.length) throw Error();
  zip.end();
  return {file:new Blob(chunks,{type:'application/zip'}),unknown,skipped};
}

/** 读取异常与零条记录分开处理，统计只使用数字和固定标签。 */
export function report(records, files) {
  const readable = records.state === 'ok';
  const count = group => files?.filter(row=>row.group===group && row.size>0).length;
  const saved = count('assets') + count('outputs');
  const copies = count('exports') + count('psd');
  const numbers = {
    '活跃项目':records.active, '已归档项目':records.archived, '上传记录':records.upload, '生成记录':records.generated,
    '项目上传图':count('assets'), '项目生成图':count('outputs'), '工坊源图':count('suite-forge'), '缩略图':count('thumbs'),
    '反推任务':records.jobs, '已保存模板':records.suites?.length, '其他反推结果':records.drafts?.length, '其他图像':count('other'),
    '历史导出 ZIP':count('exports'), '分层 PSD':count('psd'), '含文件的项目目录':files ? projectNumbers(files).size : undefined,
  };
  const tips = [];
  if (records.state==='busy') tips.push('请等任务结束后关闭其他工作台标签页，再点「重新检查」。');
  if (records.state==='unreadable' || records.state==='timeout') tips.push('请检查网络、浏览器存储权限并重试。读取失败不能说明项目已丢失。');
  if (records.state==='large') tips.push('项目库较大，已跳过数据库检查以保护浏览器内存。');
  if (!files) tips.push('暂时无法读取本机文件，请在 Chrome 或 Edge 普通窗口中重试。');
  if (files?.some(row=>!row.size)) tips.push('发现空文件或无法识别的记录，未计入可保存的文件。');
  if (records.archived) tips.push('在项目画廊右上角点「已归档」查看旧项目。');
  if (records.active) tips.push('检测到活跃项目。若首页仍然为空，请保留现场并复制检查结果。');
  if (readable && files) {
    const actual = new Set(files.filter(row=>row.size).map(row=>row.key));
    const indexed = new Set(records.paths.map(path=>'/studio/'+path));
    const missing = [...indexed].filter(path=>!actual.has(path)).length;
    const extra = files.filter(row=>row.size && ['assets','outputs'].includes(row.group) && !indexed.has(row.key)).length;
    if (missing) tips.push('有 '+missing+' 个项目图片路径未找到对应文件。');
    if (extra) tips.push('还有 '+extra+' 个项目图片文件未关联到当前记录，请优先下载。');
  }
  if (records.suites?.length || records.jobs || count('suite-forge')) tips.push('工坊源图和分镜模板单独保存。反推不会增加项目或资产库张数。');
  if (count('exports')) tips.push('历史导出 ZIP 里可能有成图和分镜清单。请下载到自己的电脑，不要转发压缩包。');
  if (count('psd')) tips.push('发现分层 PSD，可单独下载并用图像编辑软件打开。');
  if (files && !saved && !copies && (records.state==='absent' || readable && !(records.active+records.archived))) {
    tips.push('这里没找到旧项目及其上传图或生成图。请用原浏览器和原头像重试，仍为空时查看下载记录和设备备份。');
  }
  if (files?.some(row=>row.size) || records.suites?.length || records.drafts?.length) tips.push('请先在下方保存需要的文件。');
  if (count('thumbs')) tips.push('缩略图可能只有较低分辨率。');
  const found = saved ? '找到了项目图片' : copies ? '找到了历史导出文件' : '';
  const lead = ({busy:'工作台正在使用项目库',unreadable:'项目库暂时无法读取',timeout:'项目库检查超时',large:'项目库超过检查上限',absent:found ? found+'，未找到项目库' : '当前浏览器用户下未找到项目库'})[records.state]
    ?? (!files ? '项目库可读，文件检查未完成' : records.active+records.archived ? '找到了项目记录' : found ? found+'，未找到项目记录' : '当前项目库中没有项目记录');
  return {lead,numbers,tips};
}
