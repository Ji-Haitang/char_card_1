import assert from 'node:assert/strict';
import {localServer} from '../fish-web-local.mjs';
import {launchBrowser} from '../scene3d/scripts/test-support.mjs';
const server=localServer(async()=>{throw Error('unexpected request')});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
    browser=await launchBrowser();const page=await browser.newPage();
    await page.evaluateOnNewDocument(()=>{window.confirm=()=>window.allowCharge===true});
    const url='http://127.0.0.1:'+server.address().port+'/start-screen-noST.html';
    const open=async()=>{
        await page.goto(url);
        await page.evaluate(()=>{window.fishMcp={connected:()=>true,balance:async()=>8000}});
        await page.locator('[data-action="apiconfig"]').click();
        await page.waitForSelector('#sr-enabled',{timeout:4000}).catch(async e=>{console.log(await page.evaluate(()=>document.querySelector('#speech-panel-root')?.innerText));throw e});
    };
    await open();
    const toggle=async()=>{
        await page.$eval('#sr-enabled',el=>el.click());
        await page.waitForFunction(()=>!document.querySelector('#sr-enabled').disabled);
        return page.evaluate(()=>[document.querySelector('#sr-enabled').checked,document.querySelector('#sr-status').textContent]);
    };
    await page.select('#speech-config-form [name=channel]','mcp');
    await page.$eval('#speech-mcp [data-action=balance]',el=>el.click());
    await page.waitForFunction(()=>document.querySelector('#speech-mcp [data-account]').textContent.includes('8000'));
    assert.match((await toggle())[1],/请先勾选/);
    await page.$eval('[name=acceptMcp]',el=>el.click());
    assert.match((await toggle())[1],/已取消/);
    assert.equal(await page.evaluate(async()=>(await speechService.getConfig()).provider.channel),'api');
    await page.evaluate(()=>window.allowCharge=true);
    const [enabled,message]=await toggle();assert.ok(enabled,message);
    await open();
    assert.deepEqual(await page.evaluate(()=>[document.querySelector('#sr-enabled').checked,document.querySelector('#speech-config-form [name=channel]').value]),[true,'mcp']);
    assert.equal((await toggle())[0],false);
    console.log('PASS title: balance, consent, cancellation, enable with no API key, reload, disable');
}finally{await browser?.close();server.closeAllConnections();server.close()}
