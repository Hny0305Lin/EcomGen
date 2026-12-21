import init from '@sqlite.org/sqlite-wasm';
import { gunzipSync } from 'fflate';
let pool, catalog;
/** 打开本地项目不依赖套图库下载。 */
export async function initializeDatabase(onStorage) {
  const sqlite = await init({ printErr: () => {} });
  onStorage();
  pool = await sqlite.installOpfsSAHPoolVfs({ name:'ecomgen', initialCapacity:6 });
}

class InviteExpired extends Error {}
async function initializeCatalog() {
  if (catalog) return;
  const response = await fetch('/suites.bin', { signal: AbortSignal.timeout(60000) });
  if (response.status === 403) throw new InviteExpired('访问已过期，请重新打开工作台并输入邀请码。');
  if (!response.ok) throw Error('无法下载套图库');
  const compressed = await response.arrayBuffer();
  const { index, data, hash } = JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(compressed))));
  if (!index?.length || index.length !== data?.length) throw Error('套图库内容不完整');
  const documents = new Map(index.map(({ id }, i) => [id, data[i]]));
  catalog = { prepare(sql) {
    if (sql.startsWith('SELECT data')) return { get: id => documents.has(id) ? { data:documents.get(id) } : undefined };
    if (sql.startsWith('SELECT id,')) return { all: () => index };
    if (sql.startsWith('SELECT value')) return { get: () => ({value:hash}) };
    throw Error('Unknown catalog query');
  }};
}

/** 接口和恢复的任务共享首次下载及建索引。失败后下一次调用可重试。 */
export function createSuiteLoader(suiteCatalog) {
  let ready;
  return () => ready ??= initializeCatalog().then(() => suiteCatalog.refresh()).catch(error => {
    ready = undefined;
    if (error instanceof InviteExpired) throw error;
    throw Error('套图库加载失败，请检查网络后重试。', { cause:error });
  });
}

/** 复用仓库的 SQL、迁移和嵌套事务。 */
export default class Database {
  constructor(name, opts) {
    if (opts?.readonly) {
      if (!catalog) throw Error('套图库尚未加载');
      return catalog;
    }
    this.db = new pool.OpfsSAHPoolDb(name);
  }
  close() { this.db.close(); }
  pragma(sql) { if (!sql.startsWith('journal_mode')) this.exec('PRAGMA '+sql); }
  exec(sql) { this.db.exec(sql); }
  transaction(fn) {
    const invoke = (...args) => this.db.savepoint(() => fn(...args));
    invoke.immediate = invoke;
    return invoke;
  }
  prepare(sql) {
    const query = (args) => {
      const stmt = this.db.prepare(sql);
      try {
        if (args.length === 1 && args[0] && typeof args[0] === 'object' && !(args[0] instanceof Uint8Array)) {
          for (const [key, value] of Object.entries(args[0])) {
            const i = stmt.getParamIndex('@'+key);
            if (i) stmt.bind(i, value ?? null);
          }
        } else if (args.length) stmt.bind(args.map(v => v ?? null));
        const rows = [];
        while (stmt.step()) rows.push(stmt.get({}));
        return rows;
      } finally { stmt.finalize(); }
    };
    return { get: (...args) => query(args)[0], all: (...args) => query(args),
      run: (...args) => { query(args); return {changes:this.db.changes()}; } };
  }
}
