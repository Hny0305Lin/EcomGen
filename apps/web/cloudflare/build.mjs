import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { transformWithEsbuild } from 'vite';
import { PROVIDER_BASE_URL } from '@ecomgen/contracts';
import { ECOM_TEMPLATES, templateGuidance } from '@ecomgen/ecom-skill';

// 只嵌入公开模板与静态页面。构建不读取本机配置和数据目录。
const load = path => readFile(new URL(path, import.meta.url), 'utf8');
const templates = ECOM_TEMPLATES.map(t => {
  const guidance = templateGuidance(t);
  const description = Object.values(guidance.visualFields).filter(x => !x.includes('{')).join(', ');
  return { id: t.id, name: t.name, style: description + '. Camera: ' + guidance.camera };
});
const parser = await load('../src/features/providers/parseConnectionText.ts');
const client = await transformWithEsbuild(parser + '\n' + await load('client.js'), 'client.ts', {
  loader: 'ts', format: 'iife', minify: true, sourcemap: false,
  define: { PROVIDER_BASE_URL: JSON.stringify(PROVIDER_BASE_URL), TEMPLATES: JSON.stringify(templates.map(({id, name}) => ({id, name}))) }
});
const index = (await load('index.html')).replace('@@BASE@@', PROVIDER_BASE_URL);
const inviteHash = process.env.ECOMGEN_INVITE_HASH;
if (!/^[a-f0-9]{64}$/.test(inviteHash ?? '')) throw new Error('请先设置 ECOMGEN_INVITE_HASH（随机邀请码的 SHA-256 十六进制摘要）');
const constants = { index, gate: await load('gate.html'), inviteHash, stylesheet: await load('style.css'), script: client.code, templates, upstream: PROVIDER_BASE_URL };
const bundle = Object.entries(constants).map(([name, value]) => 'const ' + name + '=' + JSON.stringify(value) + ';').join('\n') + '\n' + await load('worker.mjs');
const directory = new URL('dist/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL('worker.mjs', directory), bundle);
console.log(templates.length + ' templates', Buffer.byteLength(bundle) + ' bytes');
