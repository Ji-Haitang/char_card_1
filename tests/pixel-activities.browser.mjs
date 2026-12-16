import assert from 'node:assert/strict';
import {launchBrowser,workspace} from '../scene3d/scripts/test-support.mjs';
import {startTestServer} from '../scene3d/scripts/test-server.mjs';
const server=await startTestServer({gameRoot:workspace}), browser=await launchBrowser();
try {
  const page=await browser.newPage(), errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  for (const [width,height] of [[390,844],[844,390],[1280,720],[1024,768],[320,568]]) {
    await page.setViewport({width,height});
    const load=async name=>{
      await page.goto(`${server.origin}/${name}.html?theme=pixel`);
      await page.evaluate(()=>document.fonts.ready);
    };
    await load('alchemy');
    const valid=await page.evaluate(()=>{
      const button=document.querySelector('#start-alchemy-btn'), rect=button.getBoundingClientRect();
      const art=document.querySelector('.furnace-image').getBoundingClientRect();
      const size=Math.min(art.width,art.height), holeY=art.bottom-size*266/956;
      return getComputedStyle(button).borderRadius==='50%' && Math.abs(rect.width-rect.height)<1 &&
        Math.abs(rect.x+rect.width/2-art.x-art.width/2)<1 && Math.abs(rect.y+rect.height/2-holeY)<size*.045;
    });
    assert.ok(valid,`炉口未对齐 ${width}`);
    await page.evaluate(()=>{herbs[Object.keys(herbs)[0]]=6});
    await page.click('#start-alchemy-btn');
    await page.evaluate(()=>changeHerbCount(Object.keys(herbs)[0],6));
    await page.click('#herb-modal-overlay .primary');
    assert.ok(await page.evaluate(()=>{
      const fire=document.querySelector('#furnace-fire-bg'),temp=document.querySelector('#temp-value').getBoundingClientRect();
      const art=document.querySelector('.furnace-image').getBoundingClientRect();
      return !document.querySelector('#start-alchemy-btn').checkVisibility() && fire.checkVisibility() &&
        getComputedStyle(fire).backgroundImage.includes('radial-gradient') &&
        Math.abs(temp.y+temp.height/2-art.bottom+Math.min(art.width,art.height)*266/956)<2;
    }),`点火后炉温或火焰异常 ${width}`);
    await load('blackjack');
    await page.type('#bet-amount','25');await page.click('#deal');
    if(width>height) assert.ok(await page.$eval('#stand',b=>b.getBoundingClientRect().bottom<=innerHeight),`停牌超出首屏 ${width}`);
    await load('farm');await page.click('#btnShop');await page.waitForSelector('.shop .card',{visible:true,timeout:3000});
    await load('turn-based-battle-new');
    assert.ok(await page.evaluate(()=>{
      const tag=document.querySelector('.turn-indicator').getBoundingClientRect();
      return [...document.querySelectorAll('.player-status-area,.enemy-status-area')].every(el=>{
        const r=el.getBoundingClientRect();return r.bottom<=tag.top||r.right<=tag.left||r.left>=tag.right;
      });
    }),`回合牌遮挡 ${width}`);
    await load('start-screen-noST');await page.click('[data-action=new]');
    await page.waitForSelector('#new-journey-modal input',{visible:true,timeout:3000});
    console.log(`${width}x${height} passed`);
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();await server.close()}
