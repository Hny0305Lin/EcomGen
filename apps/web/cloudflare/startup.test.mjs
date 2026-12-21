import {afterEach, describe, expect, it, vi} from 'vitest';
import bootstrap from './bootstrap.js?raw';

// 执行发布用的启动代码，只替换由构建脚本填入的动态入口，分开控制入口和首页的加载。
const AsyncFunction = (async () => {}).constructor;
const start = new AsyncFunction('navigator', 'Worker', 'location', 'window', 'entry',
  bootstrap.replace("import('@@ENTRY@@')", 'entry'));

async function openStudio(pathname = '/', entry = Promise.resolve()) {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="root"></div>';
  const root = document.getElementById('root');
  const page = new EventTarget();
  const serviceWorker = Object.assign(new EventTarget(), {
    register: async () => {}, ready: Promise.resolve(), controller: {},
  });
  let active = false;
  class Worker {
    constructor() { queueMicrotask(() => this.onmessage({data: {ready: true}})); }
    postMessage(data) { if (data.activate) active = true; }
    terminate() {}
  }
  const done = start({serviceWorker, locks: {}, storage: {getDirectory() {}}}, Worker, {pathname}, page, entry);
  await vi.advanceTimersByTimeAsync(0);
  return {root, page, done, active: () => active, request(path) {
    const event = new Event('message');
    const data = {studio: true, method: 'GET', url: 'https://studio.test' + path};
    serviceWorker.dispatchEvent(Object.assign(event, {data, ports: [{}]}));
  }};
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('浏览器工作台启动', () => {
  it('入口已下载时仍等待首页，收到项目列表请求后才恢复任务', async () => {
    const studio = await openStudio();
    studio.request('/health');
    await vi.advanceTimersByTimeAsync(100);
    expect(studio.active()).toBe(false);
    expect(studio.root.hidden).toBe(true);
    studio.request('/api/v1/projects?page=1');
    await studio.done;
    expect(studio.active()).toBe(true);
    expect(studio.root.hidden).toBe(false);
    expect(document.querySelector('main')).toBeNull();
  });

  it.each(['timeout', 'preloadError'])('首页加载异常 %s 后保留可重试的提示，迟到的首页不能恢复任务', async reason => {
    const studio = await openStudio();
    if (reason === 'timeout') await vi.advanceTimersByTimeAsync(30000);
    else studio.page.dispatchEvent(new Event('vite:preloadError'));
    await studio.done;
    studio.root.textContent = '迟到的首页';
    studio.request('/api/v1/projects');
    await vi.advanceTimersByTimeAsync(0);
    expect(studio.active()).toBe(false);
    expect(document.body.textContent).not.toContain('迟到的首页');
    expect(document.querySelector('[role=alert]')).toHaveTextContent(reason === 'timeout' ? '项目画廊超时' : '项目画廊失败');
    expect(document.querySelector('button')).toHaveTextContent('重新加载');
  });

  it('入口超时后，即使入口随后加载成功也不启动队列', async () => {
    const entry = Promise.withResolvers();
    const studio = await openStudio('/', entry.promise);
    await vi.advanceTimersByTimeAsync(30000);
    await studio.done;
    entry.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(studio.active()).toBe(false);
    expect(document.querySelector('[role=alert]')).toHaveTextContent('工作台界面超时');
    expect(document.querySelector('button')).toHaveTextContent('重新加载');
  });

  it('直接打开资产库时不等待首页请求', async () => {
    const studio = await openStudio('/library');
    await studio.done;
    expect(studio.root.hidden).toBe(false);
    expect(studio.active()).toBe(true);
  });
});
