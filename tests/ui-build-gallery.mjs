import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { access, readFile, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const galleryDir = path.join(root, 'tests', 'ui-visual');
const outputPath = path.join(galleryDir, 'review.html');
const inputs = [
  { key: 'mini', label: '小游戏', file: path.join(galleryDir, 'mini-review', 'report.json') },
  { key: 'rouge', label: '主游戏与开局', file: path.join(galleryDir, 'rouge-review', 'ui-visual-report.json') },
];
const imagePattern = /\.(?:png|jpe?g|webp|gif|avif)(?:[?#].*)?$/i;
const imageFieldPattern = /^(?:screenshot|screenshotpath|image|imagepath|thumbnail|src|file|filepath|path)$/i;

async function exists(filepath) {
  try { await access(filepath, constants.F_OK); return true; }
  catch (_error) { return false; }
}

function toSlash(value) {
  return String(value).replace(/\\/g, '/');
}

function safeDecode(value) {
  try { return decodeURIComponent(value); }
  catch (_error) { return value; }
}

function normalizeImageReference(reference) {
  let value = String(reference).trim();
  if (/^file:/i.test(value)) {
    try { value = fileURLToPath(value); }
    catch (_error) { value = value.replace(/^file:\/\//i, ''); }
  }
  value = safeDecode(value);
  value = value.replace(/[?#].*$/, '');
  return value;
}

async function resolveImage(reference, reportFile) {
  const raw = normalizeImageReference(reference);
  const candidates = path.isAbsolute(raw) || /^[a-z]:[\\/]/i.test(raw)
    ? [path.resolve(raw)]
    : [
        path.resolve(root, raw),
        path.resolve(galleryDir, raw),
        path.resolve(path.dirname(reportFile), raw),
      ];
  for (const candidate of candidates) if (await exists(candidate)) return { absolute: candidate, exists: true };
  return { absolute: candidates[0], exists: false };
}

function metadataFrom(record, inherited) {
  const next = { ...inherited };
  if (!record || typeof record !== 'object' || Array.isArray(record)) return next;
  const textFields = ['page', 'pageName', 'screen', 'scene', 'route', 'filename', 'name', 'title', 'label', 'kind', 'mode', 'theme', 'status', 'layout', 'category', 'type'];
  for (const key of textFields) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) next[key] = value.trim();
  }
  if (typeof record.target === 'string' && record.target.trim()) next.target = record.target.trim();
  if (typeof record.viewport === 'string') next.viewport = record.viewport;
  else if (record.viewport && typeof record.viewport === 'object') {
    const width = Number(record.viewport.width);
    const height = Number(record.viewport.height);
    if (width > 0 && height > 0) next.viewport = `${width}x${height}`;
    else if (typeof record.viewport.name === 'string') next.viewport = record.viewport.name;
  }
  if (Number(record.width) > 0 && Number(record.height) > 0) next.viewport = `${Number(record.width)}x${Number(record.height)}`;
  return next;
}

function classify(sourceKey, metadata, reference) {
  if (sourceKey === 'mini') return '小游戏';
  if (metadata.kind === 'start' || /^start-/i.test(metadata.name || path.basename(reference))) return '开局';
  return '主游戏';
}

function readableViewport(metadata, reference) {
  const text = [metadata.viewport, reference, metadata.name, metadata.title, metadata.label].filter(Boolean).join(' ');
  const match = text.match(/(\d{2,5})\s*[x×]\s*(\d{2,5})/i);
  if (match) return `${match[1]}×${match[2]}`;
  if (metadata.viewport) return String(metadata.viewport);
  return '尺寸未标注';
}

function safeSearch(fields) {
  return fields.filter(Boolean).map(value => String(value)).join(' ').toLocaleLowerCase('zh-CN');
}

async function readReport(input) {
  const text = await readFile(input.file, 'utf8');
  let report;
  try { report = JSON.parse(text); }
  catch (error) { throw new Error(`无法解析 ${path.relative(root, input.file)}: ${error.message}`); }
  const found = [];
  const seen = new Set();

  async function add(reference, metadata) {
    const normalized = normalizeImageReference(reference);
    if (!imagePattern.test(normalized)) return;
    const resolved = await resolveImage(reference, input.file);
    const relative = toSlash(path.relative(galleryDir, resolved.absolute));
    const key = `${input.key}:${relative.toLocaleLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    const category = classify(input.key, metadata, reference);
    const basename = path.basename(normalized);
    const viewport = readableViewport(metadata, reference);
    const title = metadata.name || metadata.label || [metadata.title || metadata.page, metadata.kind, metadata.theme].filter(Boolean).join(' · ') || basename.replace(imagePattern, '');
    const detail = [metadata.page || metadata.target || metadata.route, viewport, metadata.kind, metadata.theme, metadata.status].filter(Boolean).join(' · ');
    found.push({
      category,
      title,
      filename: basename,
      viewport,
      detail,
      source: input.label,
      image: toSlash(relative).split('/').map(encodeURIComponent).join('/'),
      imagePath: relative,
      available: resolved.exists,
      search: safeSearch([category, title, basename, detail, input.label, relative]),
    });
  }

  async function walk(value, metadata = {}, keyHint = '') {
    if (typeof value === 'string') {
      if (imagePattern.test(value) && (imageFieldPattern.test(keyHint) || imagePattern.test(value))) await add(value, metadata);
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) await walk(entry, metadata, keyHint);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const localMetadata = metadataFrom(value, metadata);
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string' && imagePattern.test(child)) await add(child, localMetadata);
    }
    for (const [key, child] of Object.entries(value)) {
      if (child && typeof child === 'object') await walk(child, localMetadata, key);
    }
  }

  await walk(report);
  return { input, report, items: found };
}

function escapeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function makeHtml(items, sourceSummary, missingImages) {
  const embeddedItems = escapeInlineJson(items);
  const embeddedSources = escapeInlineJson(sourceSummary);
  const embeddedMissing = escapeInlineJson(missingImages);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>UI 截图巡检画廊</title>
<style>
:root{color-scheme:dark;--bg:#08090b;--panel:#111317;--panel2:#171a1f;--ink:#f4efe3;--muted:#aaa79f;--line:#e6e1d6;--gold:#e3b65a;--red:#8f241e}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif}button,input,select{font:inherit}header{position:sticky;top:0;z-index:3;background:rgba(8,9,11,.96);border-bottom:1px solid var(--line);box-shadow:0 2px 0 #000}
.wrap{width:min(1480px,100%);margin:auto;padding:14px 18px}.top{display:flex;align-items:center;justify-content:space-between;gap:14px}.brand{display:flex;align-items:center;gap:12px}.brand-mark{width:18px;height:18px;border:1px solid var(--gold);box-shadow:inset 0 0 0 3px var(--bg),inset 0 0 0 4px var(--gold);transform:rotate(45deg)}h1{font-size:clamp(18px,2.2vw,25px);margin:0;color:var(--ink);letter-spacing:.04em}.summary{color:var(--muted);font-size:12px;text-align:right}.toolbar{display:flex;gap:9px;align-items:center;flex-wrap:wrap;margin-top:14px}.tabs{display:flex;gap:6px;flex-wrap:wrap}.tabs button,.control{min-height:36px;border:1px solid #77756e;border-radius:0;background:var(--panel);color:var(--ink);padding:6px 11px}.tabs button{cursor:pointer}.tabs button.active,.tabs button:hover{border-color:var(--gold);color:var(--gold);background:#1a1711}.control{background:#0d0f12}.control:focus-visible,.tabs button:focus-visible,.preview:focus-visible{outline:2px solid var(--gold);outline-offset:2px}input.control{width:min(300px,60vw)}select.control{min-width:140px}.count{margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums}
main{width:min(1480px,100%);margin:auto;padding:18px}.source-note{color:var(--muted);font-size:12px;margin:0 0 14px}.missing{display:none;margin:0 0 14px;padding:8px 10px;border:1px solid #805b2b;color:#edc777;background:#211a0d}.missing.show{display:block}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(290px,100%),1fr));gap:12px}.card{min-width:0;border:1px solid #69675f;background:var(--panel);box-shadow:inset 0 0 0 1px #25272b,2px 2px 0 #000}.card:hover{border-color:var(--gold)}.preview{display:block;width:100%;height:190px;padding:8px;border:0;border-bottom:1px solid #555;background:#050506;cursor:zoom-in}.preview img{display:block;width:100%;height:100%;object-fit:contain}.placeholder{height:190px;display:grid;place-items:center;background:#090a0c;color:#c79e4e;padding:20px;text-align:center;border-bottom:1px solid #555}.meta{padding:10px 12px}.meta-top{display:flex;align-items:center;gap:7px;margin-bottom:4px}.tag{border:1px solid var(--gold);color:var(--gold);padding:1px 6px;font-size:11px;white-space:nowrap}.title{font-size:14px;overflow-wrap:anywhere}.file{color:var(--muted);font:11px/1.45 ui-monospace,Consolas,monospace;overflow-wrap:anywhere;margin-top:4px}.detail{color:#cbc7bc;font-size:12px;margin-top:4px}.open{display:inline-block;margin-top:7px;color:var(--gold);font-size:12px;text-decoration:none}.open:hover{text-decoration:underline}.empty{padding:48px 12px;text-align:center;color:var(--muted);border:1px dashed #555}.viewer{width:min(96vw,1600px);max-width:none;max-height:96vh;padding:12px;border:1px solid var(--gold);background:#070809;color:var(--ink);box-shadow:0 18px 80px #000}.viewer::backdrop{background:rgba(0,0,0,.9)}.viewer-bar{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px}.viewer-bar a,.viewer-bar button{border:1px solid var(--gold);background:var(--panel);color:var(--ink);padding:6px 10px;text-decoration:none;cursor:pointer}.viewer img{display:block;max-width:calc(96vw - 32px);max-height:calc(90vh - 46px);object-fit:contain;margin:auto}.footer-note{text-align:center;color:#77766f;font-size:11px;padding:26px 12px}
@media(max-width:620px){.wrap,main{padding:12px}.top{align-items:flex-start}.summary{max-width:45%}.toolbar{align-items:stretch}.tabs{width:100%}.control{flex:1;min-width:0!important}.count{width:100%;margin:0}.preview,.placeholder{height:160px}}
</style>
</head>
<body>
<header><div class="wrap">
  <div class="top"><div class="brand"><span class="brand-mark" aria-hidden="true"></span><h1>UI 截图巡检画廊</h1></div><div class="summary" id="summary"></div></div>
  <div class="toolbar">
    <nav class="tabs" aria-label="截图分类">
      <button type="button" class="active" data-category="全部">全部</button>
      <button type="button" data-category="主游戏">主游戏</button>
      <button type="button" data-category="开局">开局</button>
      <button type="button" data-category="小游戏">小游戏</button>
    </nav>
    <select class="control" id="sizeFilter" aria-label="按截图尺寸筛选"><option value="">所有尺寸</option></select>
    <input class="control" id="keyword" type="search" placeholder="搜索页面、弹窗、主题或文件名" aria-label="关键字过滤">
    <span class="count" id="count"></span>
  </div>
</div></header>
<main>
  <p class="source-note" id="sourceNote"></p>
  <p class="missing" id="missingNote"></p>
  <section class="grid" id="grid" aria-live="polite"></section>
  <div class="footer-note">图片路径相对于本页；点击缩略图查看原图。可直接使用 file:// 打开。</div>
</main>
<dialog class="viewer" id="viewer"><div class="viewer-bar"><span id="viewerTitle"></span><div><a id="viewerOriginal" target="_blank" rel="noopener">在新标签打开原图</a> <button type="button" id="viewerClose">关闭</button></div></div><img id="viewerImage" alt="原始截图"></dialog>
<script type="application/json" id="galleryData">${embeddedItems}</script>
<script type="application/json" id="sourceData">${embeddedSources}</script>
<script type="application/json" id="missingData">${embeddedMissing}</script>
<script>
(()=>{
  const items=JSON.parse(document.getElementById('galleryData').textContent);
  const sources=JSON.parse(document.getElementById('sourceData').textContent);
  const missing=JSON.parse(document.getElementById('missingData').textContent);
  const grid=document.getElementById('grid'), keyword=document.getElementById('keyword'), sizeFilter=document.getElementById('sizeFilter');
  const tabs=[...document.querySelectorAll('.tabs button')];
  let category='全部';
  const sizes=[...new Set(items.map(item=>item.viewport).filter(value=>value&&value!=='尺寸未标注'))].sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
  for(const size of sizes){const option=document.createElement('option');option.value=size;option.textContent=size;sizeFilter.append(option)}
  document.getElementById('summary').textContent=items.length+' 张截图 · '+sources.length+' 份报表';
  document.getElementById('sourceNote').textContent='数据内嵌自 '+sources.map(source=>source.path+'（'+source.count+' 张）').join('；');
  if(missing.length){const note=document.getElementById('missingNote');note.classList.add('show');note.textContent='报表引用但磁盘上未找到的截图：'+missing.length+' 张。此类条目仍保留路径供核查。'}
  function render(){
    const query=keyword.value.trim().toLocaleLowerCase('zh-CN'), size=sizeFilter.value;
    const filtered=items.map((item,index)=>({item,index})).filter(({item})=>(category==='全部'||item.category===category)&&(!size||item.viewport===size)&&(!query||item.search.includes(query)));
    document.getElementById('count').textContent='显示 '+filtered.length+' / '+items.length;
    grid.replaceChildren();
    if(!filtered.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='没有符合当前筛选条件的截图';grid.append(empty);return}
    for(const {item,index} of filtered){
      const card=document.createElement('article');card.className='card';
      if(item.available){
        const preview=document.createElement('button');preview.type='button';preview.className='preview';preview.dataset.index=String(index);preview.setAttribute('aria-label','查看原图：'+item.title);
        const image=document.createElement('img');image.loading='lazy';image.decoding='async';image.src=item.image;image.alt=item.title;preview.append(image);card.append(preview);
      }else{
        const placeholder=document.createElement('div');placeholder.className='placeholder';placeholder.textContent='截图文件不存在';card.append(placeholder);
      }
      const meta=document.createElement('div');meta.className='meta';
      const top=document.createElement('div');top.className='meta-top';
      const tag=document.createElement('span');tag.className='tag';tag.textContent=item.category;top.append(tag);
      const title=document.createElement('span');title.className='title';title.textContent=item.title;top.append(title);meta.append(top);
      const file=document.createElement('div');file.className='file';file.textContent=item.imagePath;meta.append(file);
      if(item.detail){const detail=document.createElement('div');detail.className='detail';detail.textContent=item.detail;meta.append(detail)}
      if(item.available){const open=document.createElement('a');open.className='open';open.href=item.image;open.target='_blank';open.rel='noopener';open.textContent='打开原图 ↗';meta.append(open)}
      card.append(meta);grid.append(card);
    }
  }
  for(const tab of tabs)tab.addEventListener('click',()=>{category=tab.dataset.category;tabs.forEach(button=>button.classList.toggle('active',button===tab));render()});
  keyword.addEventListener('input',render);sizeFilter.addEventListener('change',render);
  const viewer=document.getElementById('viewer'), viewerImage=document.getElementById('viewerImage'), viewerTitle=document.getElementById('viewerTitle'), viewerOriginal=document.getElementById('viewerOriginal');
  grid.addEventListener('click',event=>{const button=event.target.closest('.preview');if(!button)return;const item=items[Number(button.dataset.index)];if(!item)return;viewerImage.src=item.image;viewerImage.alt=item.title;viewerTitle.textContent=item.title+' · '+item.viewport;viewerOriginal.href=item.image;if(typeof viewer.showModal==='function')viewer.showModal();else window.open(item.image,'_blank','noopener')});
  document.getElementById('viewerClose').addEventListener('click',()=>viewer.close());
  viewer.addEventListener('click',event=>{if(event.target===viewer)viewer.close()});
  render();
})();
</script>
</body>
</html>
`;
}

const loaded = await Promise.all(inputs.map(readReport));
const uniqueItems = new Map();
for (const entry of loaded) {
  for (const item of entry.items) {
    const key = `${item.category}:${item.imagePath.toLocaleLowerCase()}`;
    const previous = uniqueItems.get(key);
    if (!previous || (!previous.available && item.available)) uniqueItems.set(key, item);
  }
}
const items = [...uniqueItems.values()];
if (!items.length) throw new Error('报表中都没有找到图片路径；未生成空画廊。');
const missingImages = items.filter(item => !item.available).map(item => ({ source: item.source, path: item.imagePath, title: item.title }));
const sourceSummary = loaded.map(entry => ({ path: path.relative(root, entry.input.file).replace(/\\/g, '/'), count: entry.items.length }));
await writeFile(outputPath, makeHtml(items, sourceSummary, missingImages), 'utf8');
console.log(JSON.stringify({
  output: path.relative(root, outputPath).replace(/\\/g, '/'),
  reports: sourceSummary,
  totalScreenshots: items.length,
  missingImages: missingImages.length,
  categories: Object.fromEntries(['主游戏', '开局', '小游戏'].map(category => [category, items.filter(item => item.category === category).length])),
}, null, 2));
if (missingImages.length) process.exitCode = 1;
