import {initWasm,Resvg} from '@resvg/resvg-wasm';
import {readFile,writeFile} from './files.ts';

let svgReady;
const color = c => typeof c==='string' ? c : c ? 'rgba('+[c.r,c.g,c.b,c.alpha??1].join(',')+')' : 'transparent';
function canvas(w,h,bg) {
  if (!(w>0 && h>0 && w*h<=150000000)) throw Error('图片尺寸超过浏览器可处理范围');
  const target=new OffscreenCanvas(w,h), c=target.getContext('2d',{willReadFrequently:true});
  if (!c) throw Error('无法创建绘图画布');
  if (bg) {c.fillStyle=color(bg);c.fillRect(0,0,w,h);}
  c.imageSmoothingQuality='high';
  return c;
}
async function decode(input,raw) {
  if (input.create) {const {width,height,background}=input.create;return canvas(width,height,background).canvas;}
  if (typeof input==='string') input=await readFile(input);
  if (raw) {
    const {width,height,channels}=raw, c=canvas(width,height),image=c.createImageData(width,height);
    for(let i=0,j=0;i<image.data.length;i+=4,j+=channels){
      image.data[i]=input[j];image.data[i+1]=input[j+(channels>2?1:0)];image.data[i+2]=input[j+(channels>2?2:0)];image.data[i+3]=channels===4?input[j+3]:255;
    }
    c.putImageData(image,0,0);return c.canvas;
  }
  if (input[0]===60 && input.subarray(0,5).toString().startsWith('<svg')) {
    svgReady??=initWasm(fetch('/resvg.wasm'));
    await svgReady;
    const src=input.toString(), svg=new Resvg(src), rendered=svg.render();
    try {
      const {width,height,pixels}=rendered, c=canvas(width,height);
      c.putImageData(new ImageData(new Uint8ClampedArray(pixels),width,height),0,0);
      // The worker has no font files. Draw the series caption and annotations with installed browser fonts.
      for (const [,attrs,text] of src.matchAll(/<text ([^>]+)>([^<]*)<\/text>/g)) {
        const a=Object.fromEntries(Array.from(attrs.matchAll(/([\w-]+)="([^"]*)"/g),m=>[m[1],m[2]]));
        c.font=a['font-size']+'px sans-serif';c.fillStyle=a.fill;c.textAlign=a['text-anchor']||'start';
        c.fillText(text.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&'),Number(a.x),Number(a.y));
      }
      return c.canvas;
    } finally { rendered.free();svg.free(); }
  }
  return createImageBitmap(new Blob([input]),{imageOrientation:'from-image'});
}
// Canvas 解码后总会给出 RGBA，只有原始 PNG 才能区分不带透明通道的图片和涂满的选区。
function pngHasAlpha(bytes) {
  if (bytes[0]!==0x89 || bytes.length<33) return false;
  const png=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if (png.toString('hex',0,8)!=='89504e470d0a1a0a') return false;
  // IHDR 的颜色类型 4 和 6 自带 alpha，其余类型可在首个 IDAT 前通过 tRNS 指定透明度。
  if (png[25]===4 || png[25]===6) return true;
  for (let offset=33;offset+12<=png.length;offset+=12+png.readUInt32BE(offset)) {
    const type=png.toString('ascii',offset+4,offset+8);
    if (type==='IDAT') break;
    if (type==='tRNS') return true;
  }
  return false;
}
function density(bytes,dpi) {
  const chunk=Buffer.alloc(21);chunk.writeUInt32BE(9);chunk.write('pHYs',4);
  for (const offset of [8,12]) chunk.writeUInt32BE(Math.round(dpi/0.0254),offset);
  chunk[16]=1;
  let crc=0xffffffff;
  for (const b of chunk.subarray(4,17)) {crc^=b;for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  chunk.writeUInt32BE((crc^0xffffffff)>>>0,17);
  const start=bytes.toString('ascii',37,41)==='pHYs'?54:33;
  return Buffer.concat([bytes.subarray(0,33),chunk,bytes.subarray(start)]);
}
export default function sharp(input,opts={}) {
  const operations=[];
  let format='png',quality=0.92,gray=false,channel,dpi;
  function add(fn){operations.push(fn);return pipe;}
  async function render(){
    let img=await decode(input,opts.raw);
    for(const op of operations){const prev=img;img=await op(img);if(prev!==img)prev.close?.();}
    if(img instanceof OffscreenCanvas)return img;
    const c=canvas(img.width,img.height);c.drawImage(img,0,0);img.close();return c.canvas;
  }
  function effect(filter,flipX=false,flipY=false,bg){return add(img=>{
    const c=canvas(img.width,img.height,bg);c.filter=filter;
    c.translate(flipX?img.width:0,flipY?img.height:0);c.scale(flipX?-1:1,flipY?-1:1);c.drawImage(img,0,0);return c.canvas;
  });}
  const pipe={
    async metadata(){
      const data=typeof input==='string'?await readFile(input):input;
      const image=await decode(data,opts.raw),{width,height}=image; image.close?.();
      const format=data[0]===255?'jpeg':data[0]===82?'webp':'png';
      return {width,height,format,...(format==='png' && !opts.raw && {hasAlpha:pngHasAlpha(data)})};
    },
    rotate:()=>pipe,autoOrient:()=>pipe,ensureAlpha:()=>pipe,removeAlpha:()=>pipe,
    greyscale(){gray=true;return pipe;},extractChannel(n){channel=n==='alpha'?3:n;return pipe;},
    flop:()=>effect('none',true),flip:()=>effect('none',false,true),
    modulate:({hue,saturation,brightness})=>effect('hue-rotate('+hue+'deg) saturate('+saturation+') brightness('+brightness+')'),
    flatten:({background})=>effect('none',false,false,background),blur:n=>effect('blur('+n+'px)'),
    extract:({left,top,width,height})=>add(img=>{const c=canvas(width,height);c.drawImage(img,-left,-top);return c.canvas;}),
    resize(w,h,settings={}){
      if(typeof w==='object'){settings=w;h=w.height;w=w.width;}
      return add(img=>{
        const scale=Math.min(w?w/img.width:Infinity,h?h/img.height:Infinity,settings.withoutEnlargement?1:Infinity);
        const dw=settings.fit==='fill'?w:Math.max(1,Math.round(img.width*scale));
        const dh=settings.fit==='fill'?h:Math.max(1,Math.round(img.height*scale));
        const c=settings.fit==='contain'?canvas(w,h,settings.background):canvas(dw,dh);
        c.drawImage(img,Math.floor((c.canvas.width-dw)/2),Math.floor((c.canvas.height-dh)/2),dw,dh);return c.canvas;
      });
    },
    composite:layers=>add(async img=>{
      const c=canvas(img.width,img.height);c.drawImage(img,0,0);
      for(const layer of layers){const next=await decode(layer.input,layer.raw);c.drawImage(next,layer.left??0,layer.top??0);next.close?.();}
      return c.canvas;
    }),
    async stats(){const img=await render(),{data}=img.getContext('2d').getImageData(0,0,img.width,img.height);
      let min=255;for(let i=3;i<data.length;i+=4)min=Math.min(min,data[i]);return {channels:[{},{},{},{min}]};},
    withMetadata(o){dpi=o.density;return pipe;},
    png(){format='png';return pipe;},jpeg(o){format='jpeg';quality=(o?.quality??92)/100;return pipe;},
    webp(o){format='webp';quality=(o?.quality??80)/100;return pipe;},raw(){format='raw';return pipe;},
    async toFile(path){return writeFile(path,await pipe.toBuffer());},
    async toBuffer(options){
      const img=await render(),{width,height}=img;
      let data;
      if(format==='raw'){
        const rgba=img.getContext('2d').getImageData(0,0,width,height).data;
        if(gray||channel!==undefined){
          data=Buffer.alloc(width*height);
          for(let i=0,j=0;i<rgba.length;i+=4,j++)data[j]=gray?Math.round(rgba[i]*.2126+rgba[i+1]*.7152+rgba[i+2]*.0722):rgba[i+channel];
        } else data=Buffer.from(rgba.buffer);
      } else {
        const blob=await img.convertToBlob({type:'image/'+format,quality});
        data=Buffer.from(await blob.arrayBuffer());
        if(dpi&&format==='png')data=density(data,dpi);
      }
      return options?.resolveWithObject?{data,info:{width,height,format}}:data;
    }
  };
  return pipe;
}
