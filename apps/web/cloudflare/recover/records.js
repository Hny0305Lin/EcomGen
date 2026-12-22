import init from '@sqlite.org/sqlite-wasm';

// 绝不安装工作台的磁盘 VFS。即使以只读方式打开逻辑库，初始化池也可能整理或新建文件。
self.sqlite3ApiConfig = {disable:{vfs:{opfs:true,'opfs-vfs':true,'opfs-wl':true,'opfs-sahpool':true,kvvfs:true}}};

async function snapshot() {
  const root = await navigator.storage.getDirectory();
  let files;
  try {
    const pool = await root.getDirectoryHandle('.ecomgen', {create:false});
    files = await pool.getDirectoryHandle('.opaque', {create:false});
  } catch (error) {
    if (error.name === 'NotFoundError') return {state:'absent'};
    throw error;
  }
  // 当前固定版本的 SQLite SAH Pool 用首个 4096 字节保存逻辑文件名和标志。
  const offset = 4096;
  let database, occupied = false;
  for await (const handle of files.values()) {
    if (handle.kind !== 'file') continue;
    const file = await handle.getFile();
    if (!file.size) continue;
    const path = (await file.slice(0,512).text()).split('\0')[0];
    if (path || file.size > offset) occupied = true;
    if (path === '/studio.sqlite') {
      if (database || file.size <= offset || (await file.slice(offset,offset+16).text()) !== 'SQLite format 3\0') return {state:'unreadable'};
      database = file.slice(offset);
    } else if (file.size > offset && (path.startsWith('/studio.sqlite-') || (await file.slice(offset,offset+16).text()) === 'SQLite format 3\0')) {
      // 日志可能还要回放，或有多份库。不能擅自挑一份报成空库。
      return {state:'unreadable'};
    }
  }
  if (!database) return {state:occupied ? 'unreadable' : 'absent'};
  if (database.size > 256 * 1024 * 1024) return {state:'large'};
  return {state:'ready',database};
}

async function inspect(database) {
  const {oo1, wasm, capi} = await init({printErr:()=>{}});
  const db = new oo1.DB(':memory:');
  const data = wasm.allocFromTypedArray(new Uint8Array(await database.arrayBuffer()));
  try {
    const size = database.size;
    const rc = capi.sqlite3_deserialize(db.pointer,'main',data,size,size,capi.SQLITE_DESERIALIZE_READONLY);
    if (rc !== capi.SQLITE_OK) throw Error();
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY');
    if (db.selectValue('PRAGMA quick_check(1)') !== 'ok') return {state:'unreadable'};
    const active = db.selectValue('SELECT count(*) FROM projects WHERE archived_at IS NULL');
    const archived = db.selectValue('SELECT count(*) FROM projects WHERE archived_at IS NOT NULL');
    const upload = db.selectValue('SELECT count(*) FROM assets');
    const generated = db.selectValue('SELECT count(*) FROM outputs');
    const paths = db.selectValues('SELECT storage_path FROM assets UNION SELECT storage_path FROM outputs');
    const jobs = db.selectValue("SELECT count(*) FROM jobs WHERE type='SUITE_FORGE'");
    const suites = db.selectValues('SELECT payload_json FROM user_suites ORDER BY created_at');
    // 保留未入库或套图库中已找不到的反推结果，不重复导出已入库的模板。
    const drafts = db.selectValues('SELECT payload_json FROM suite_forge_results f WHERE NOT EXISTS (SELECT 1 FROM user_suites u WHERE u.id=f.suite_id) ORDER BY f.created_at');
    return {state:'ok', active, archived, upload, generated, paths, jobs, suites, drafts};
  } finally {
    db.close();
    wasm.dealloc(data);
  }
}

async function scan() {
  const copy = await navigator.locks.request('studio-database',{ifAvailable:true}, lock => lock ? snapshot() : {state:'busy'});
  if (copy.state !== 'ready') return copy;
  return inspect(copy.database);
}
scan().then(result=>self.postMessage(result)).catch(()=>self.postMessage({state:'unreadable'}));
