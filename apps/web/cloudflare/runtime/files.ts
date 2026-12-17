import {createStore, get, set, del, delMany, keys} from 'idb-keyval';
import {EventEmitter} from 'events';
import {gunzipSync as gunzip, zipSync} from 'fflate';
const files = createStore('ecomgen-files','files');
export const mkdir = async () => {};
export const mkdirSync = () => {};
export const tmpdir = () => '/tmp';
export const mkdtemp = async prefix => prefix+crypto.randomUUID();
export const fileURLToPath = url => url.pathname;
export const gunzipSync = data => Buffer.from(gunzip(data));
export async function writeFile(path, bytes) { await set(path,new Blob([bytes]),files); }
async function file(path) {
  const data = await get(path,files);
  if (!data) throw Object.assign(Error('文件不存在'),{code:'ENOENT'});
  return data;
}
export async function readFile(path, enc) {
  const data = await file(path);
  return enc ? data.text() : Buffer.from(await data.arrayBuffer());
}
export const createReadStream = path => file(path);
export async function stat(path) { return {size:(await file(path)).size}; }
export async function rename(path, dest) { await set(dest,await file(path),files); await del(path,files); }
export const unlink = path => del(path,files);
export async function rm(path, opts) {
  if (!opts?.recursive) return unlink(path);
  await delMany((await keys(files)).filter(key=>key.startsWith(path+'/')),files);
}
export async function readdir(path) {
  return (await keys(files)).filter(k=>k.startsWith(path+'/')).map(k=>k.slice(path.length+1)).filter(k=>!k.includes('/'));
}
export function createWriteStream(path) {
  const stream = new EventEmitter();
  stream.destroy = () => stream.removeAllListeners();
  stream.end = async bytes => { await writeFile(path,bytes); stream.emit('close'); };
  return stream;
}
export default function archiver() {
  const zip = new EventEmitter(), entries = new Map();
  let destination;
  zip.pipe = stream => { destination = stream; };
  zip.file = (path,{name}) => entries.set(name,path);
  zip.append = (data,{name}) => entries.set(name,data);
  zip.finalize = async () => {
    const data = Object.create(null);
    for (const [name,content] of entries) data[name] = typeof content === 'string' ? await readFile(content) : content;
    await destination.end(zipSync(data,{level:0}));
  };
  return zip;
}
