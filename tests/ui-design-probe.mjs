import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd();
const require=createRequire(path.join(root,'scene3d/package.json'));
const puppeteer=require('puppeteer-core');
const out=path.join(root,'tests/ui-visual/design-probe');
await mkdir(out,{recursive:true});
const browser=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--disable-gpu','--mute-audio']});
const results=[];
try {
for(const [name,file,w,h,action] of [
['start','start-screen-noST.html',1280,720,''],
['start-mobile','start-screen-noST.html',390,844,''],
['creation','start-screen-noST.html',390,844,'create'],
['main','index.html',1280,720,'menu'],
['settings','index.html',390,844,'settings'],
['inventory','index.html',390,844,'inventory'],
['profile','index.html',844,390,'profile'],
['confirm','index.html',390,844,'confirm'],
['config','index.html',390,844,'config'],
['blackjack-small','blackjack.html',320,568,'blackjack-hand'],
['battle-items-short','turn-based-battle-new.html',844,390,'battle-items']
]){
if(process.env.PROBE_FILTER && !new RegExp(process.env.PROBE_FILTER).test(name))continue;
const page=await browser.newPage();
await page.setViewport({width:w,height:h,deviceScaleFactor:1});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const creation={n:'侠客',d:'普通',t:{根骨:20,悟性:15,心性:35,魅力:10},bg:'A'};
await page.goto('http://127.0.0.1:8781/'+file+(file==='index.html'?'?intent=newGame&creation='+encodeURIComponent(JSON.stringify(creation)):''),{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,file==='index.html'?2500:500));
await page.evaluate(async ({action,w,h})=>{
if(document.querySelector('#main-viewport')){
  applyUIStyle(0);layoutMode=w>h?1:0;applyLayoutMode(layoutMode);closeModal();
  if(action==='menu'){backToMap();toggleViewportDock(true);toggleDropdown('attribute-dropdown');}
  if(action==='settings')showGameSettings();
  if(action==='inventory')showInventory();
  if(action==='profile')showPlayerStats();
  if(action==='confirm')showConfirmModal('离开江湖','尚有未保存的游历记录，是否返回初始界面？',()=>{});
  if(action==='config')showConfigModal();
}
if(action==='create')document.querySelector('[data-action="new"]').click();
if(action==='blackjack-hand'){document.getElementById('bet-amount').value='10';document.getElementById('deal').click();}
if(action==='battle-items')openItemModal();
await document.fonts.ready;
},{action,w,h});
await new Promise(r=>setTimeout(r,300));
await page.screenshot({path:path.join(out,name+'.png')});
results.push({name,url:page.url(),errors,...await page.evaluate(()=>({body:document.body.className,screen:[innerWidth,innerHeight],overflow:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],controls:[...document.querySelectorAll('#inventory-modal button')].map(el=>({text:el.textContent,ancestors:el.parentElement.className,bg:getComputedStyle(el).backgroundImage,rules:[...document.styleSheets].flatMap(sheet=>{try{return [...sheet.cssRules]}catch{return []}}).filter(r=>r.selectorText&&el.matches(r.selectorText)&&(/background|border-image/.test(r.style.cssText))).map(r=>({selector:r.selectorText,style:r.style.cssText}))})),dialogs:[...document.querySelectorAll('[role="dialog"],.modal-content,.cfg-panel')].filter(el=>el.checkVisibility({visibilityProperty:true,opacityProperty:true})).map(el=>({id:el.id,cls:el.className,r:el.getBoundingClientRect().toJSON(),font:getComputedStyle(el).fontFamily,bg:getComputedStyle(el).backgroundColor}))}))});
await page.close();
}
}finally{await browser.close();}
await writeFile(path.join(out,'report.json'),JSON.stringify(results,null,2));
console.log(JSON.stringify(results.map(({name,errors,overflow})=>({name,errors,overflow})),null,2));
