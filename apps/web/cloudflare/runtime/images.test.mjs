import {afterEach, expect, it, vi} from 'vitest';
import sharp from './images.ts';

// 同一行的三个像素分别代表选区外、半透明笔触和框选内部。jsdom 不提供位图解码和离屏画布。
const selection = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAAFklEQVR4nGNgYGBg+P//f8z/////AwAgugdWJ/I5PAAAAABJRU5ErkJggg==','base64');
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['RGBA', selection, true],
  ['灰度加透明通道', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAQAAACx6dw/AAAAD0lEQVR4nGNgYPgf8/8/AAgUA1rrpEjGAAAAAElFTkSuQmCC','base64'), true],
  ['透明调色板', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABAgMAAABmjvwnAAAADFBMVEUAAAD///////8AAAA4fh26AAAAA3RSTlMAXP/BejkLAAAACklEQVR4nGOQAAAAGgAZLYj0NgAAAABJRU5ErkJggg==','base64'), true],
  ['不透明 RGB', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAIAAACUgoPjAAAAEklEQVR4nGNkYGD4//8/AwMDAA8FAv9BqncKAAAAAElFTkSuQmCC','base64'), false],
])('SKU 选区按 PNG 原始编码判断是否带透明通道（%s）', async (_, bytes, hasAlpha) => {
  vi.stubGlobal('createImageBitmap', async () => ({width:3, height:1}));
  expect(await sharp(bytes).metadata()).toMatchObject({format:'png', hasAlpha});
});

it('SKU 框选与保护笔按 alpha 提取权重，保留边缘透明度', async () => {
  class Canvas {
    width=3;
    height=1;
    getContext() {
      const data = Uint8ClampedArray.of(0,0,0,0, 255,255,255,92, 255,255,255,255);
      return {getImageData: () => ({data})};
    }
  }
  vi.stubGlobal('OffscreenCanvas', Canvas);
  vi.stubGlobal('createImageBitmap', async () => new Canvas());
  const weights = await sharp(selection).extractChannel('alpha').raw().toBuffer();
  expect([...weights]).toEqual([0,92,255]);
});
