import init from '@sqlite.org/sqlite-wasm';
import { gunzipSync } from 'fflate';
let pool, catalog;
export async function initializeDatabase() {
  const [sqlite, compressed] = await Promise.all([init({ printErr: () => {} }),
    fetch('/suites.bin').then(r => { if (!r.ok) throw Error('无法加载套图库'); return r.arrayBuffer(); })]);
  const { index, data, hash } = JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(compressed))));
  const documents = new Map(index.map(({ id }, i) => [id, data[i]]));
  catalog = { prepare(sql) {
    if (sql.startsWith('SELECT data')) return { get: id => documents.has(id) ? { data:documents.get(id) } : undefined };
    if (sql.startsWith('SELECT id,')) return { all: () => index };
    if (sql.startsWith('SELECT value')) return { get: () => ({value:hash}) };
    throw Error('Unknown catalog query');
  }};
  pool = await sqlite.installOpfsSAHPoolVfs({ name:'ecomgen', initialCapacity:6 });
}
// Keep the repository SQL, migrations and nested transactions.
export default class Database {
  constructor(name, opts) {
    if (opts?.readonly) return catalog;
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
