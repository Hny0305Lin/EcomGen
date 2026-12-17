const el = id => document.getElementById(id);
const key = el('key');
const history = [];
let file;
let source;
let busy = false;
for (const t of TEMPLATES) el('template').add(new Option(t.name, t.id));
function notify(message, bad = false) {
  el('notice').textContent = message;
  el('notice').classList.toggle('error', bad);
}
function show(item) {
  el('blank').hidden = !!item;
  el('preview').hidden = !item?.src;
  if (item?.src) el('preview').src = item.src;
  else el('preview').removeAttribute('src');
  el('caption').textContent = item?.name ?? '画面预览';
  el('download').hidden = !item?.download;
  el('download').href = item?.src ?? '';
  el('download').download = item?.download ?? '';
  el('remote').hidden = !item?.link;
  el('linkNotice').hidden = !item?.link;
  el('remote').href = item?.link ?? '';
}
function setFile(next) {
  if (next && (!['image/png','image/jpeg','image/webp'].includes(next.type) || next.size > 8*1024*1024 || !next.size)) {
    notify('请选择 8 MB 以内的 JPG、PNG 或 WebP 图片。',true);
    return;
  }
  if (source) URL.revokeObjectURL(source);
  file = next;
  source = file && URL.createObjectURL(file);
  el('remove').hidden = !file;
  el('upload').textContent = file?.name ?? '＋　选择商品图，或拖到这里';
  show(file ? {name:'商品原图',src:source} : history[0]);
  notify('');
}
el('file').onchange = e => { if (e.target.files.length) setFile(e.target.files[0]); e.target.value = ''; };
el('remove').onclick = () => setFile(null);
el('drop').ondragover = e => e.preventDefault();
el('drop').ondrop = e => { e.preventDefault(); if (e.dataTransfer.files.length) setFile(e.dataTransfer.files[0]); };
el('clear').onclick = () => { key.value = ''; el('choices').replaceChildren(); notify('密钥已清空'); };
key.onpaste = e => {
  const draft = parseConnectionText(e.clipboardData.getData('text'));
  if (!draft) return;
  e.preventDefault();
  if (!draft.apiKey || (draft.baseUrl && draft.baseUrl !== PROVIDER_BASE_URL)) {
    key.value = '';
    return notify('请使用透明人中转站的密钥或连接信息。', true);
  }
  key.value = draft.apiKey;
  notify('已识别密钥');
};
function addResult(result, name) {
  const item = {name,link:result.link};
  if (result.image) {
    const data = Uint8Array.from(atob(result.image), c => c.charCodeAt(0));
    const ext = data[0] === 255 ? 'jpeg' : data[0] === 82 ? 'webp' : 'png';
    item.src = URL.createObjectURL(new Blob([data],{type:'image/' + ext}));
    item.download = 'EcomGen-' + Date.now() + '.' + ext;
  }
  history.unshift(item);
  if (history.length > 8) {
    const removed = history.pop();
    if (removed.src) URL.revokeObjectURL(removed.src);
  }
  el('count').textContent = String(history.length);
  el('history').replaceChildren(...history.map(entry => {
    const button = document.createElement('button');
    button.title = entry.name;
    if (entry.src) {
      const image = new Image();
      image.src = entry.src;
      image.alt = entry.name;
      button.append(image);
    } else button.textContent = '链接 ↗';
    button.onclick = () => show(entry);
    return button;
  }));
  show(item);
}
async function submit(generate) {
  if (busy) return;
  if (!/^[\w.\-]{8,512}$/.test(key.value.trim())) { key.focus(); return notify('请先填写透明人 API Key。',true); }
  const body = new FormData();
  const name = el('template').selectedOptions[0].text;
  if (generate) {
    if (!file && !el('text').value.trim()) { el('text').focus(); return notify('请选择商品图或填写描述。',true); }
    for (const id of ['text','size','template','model']) body.set(id,el(id).value.trim());
    if (file) body.set('image',file);
  }
  busy = true;
  el('generate').disabled = el('discover').disabled = true;
  el('waiting').hidden = !generate;
  notify(generate ? '生成中，请勿刷新或重复提交。' : '正在读取可用模型…');
  try {
    const response = await fetch(generate ? '/generate' : '/models', {
      method: 'POST', body: generate ? body : undefined, redirect:'error',
      headers: { Authorization:'Bearer ' + key.value.trim() }
    });
    const data = await response.json();
    if (!response.ok) return notify(data.error || '请求失败，请核对用量记录。',true);
    if (generate) {
      addResult(data, name);
      notify(data.link ? '已返回临时链接，请点击「打开中转站图片」保存。' : '图片已生成，请及时下载。');
    } else {
      const models = data.models.filter(id=>/image|seedream|dall-e|flux/i.test(id));
      el('choices').replaceChildren(...models.map(id => new Option(id,id)));
      if (models.length && !models.includes(el('model').value)) el('model').value = models[0];
      notify(models.length ? '已找到 ' + models.length + ' 个候选模型，可在输入框内选择或手填。' : '未识别到生图模型，请手动填写模型 ID。');
    }
  } catch { notify('未收到有效响应。请先到中转站核对用量，再决定是否重试。',true); }
  finally {
    busy = false;
    el('generate').disabled = el('discover').disabled = false;
    el('waiting').hidden = true;
  }
}
el('discover').onclick = () => submit(false);
el('generate').onclick = () => submit(true);
window.addEventListener('pagehide',()=>{ key.value = ''; });
