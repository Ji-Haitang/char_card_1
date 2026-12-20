import {withPublicRound} from './voice-route-candidate.browser.mjs';
import {openAiConfig,clickVisibleControl} from './speech-settings-actions.mjs';
import assert from 'node:assert/strict';
const start=Date.now(), log=(...args)=>console.log(Date.now()-start,...args.map(x=>JSON.stringify(x)));
await withPublicRound(['「公开测试。」【D；平静】|山门|12:00|萧白瑚:平静|none'],async p=>{
 const click=s=>clickVisibleControl(p,s), field=n=>`#speech-config-form [name=${n}]`, input=field('concurrency'), save='#speech-config-form button[type=submit]';
 await p.browserContext().overridePermissions(new URL(p.url()).origin,['clipboard-read','clipboard-write']);
 p.removeAllListeners('dialog');p.on('dialog',d=>d.accept());
 await openAiConfig(p);
 await p.evaluate(()=>{window.submits=0;document.addEventListener('submit',e=>{if(e.target.id==='speech-config-form') submits++},true)});
 const reopen=async()=>{await click('#api-config-modal .cfg-footer button');await p.waitForSelector('#speech-config-form',{hidden:true});await p.evaluate(()=>showConfigModal());await p.waitForSelector('#speech-config-form',{visible:true})};
 const type=async(v,paste=false)=>{await click(input);const k=p.keyboard;await k.down('Control');await k.press('a');await k.up('Control');if(!v) await k.press('Backspace');else if(paste){await p.evaluate(x=>{const t=document.createElement('textarea');document.body.append(t);t.value=x;t.select();if(!document.execCommand('copy'))throw Error('copy');t.remove()},v);await click(input);await k.down('Control');await k.press('a');await k.up('Control');await k.down('Control');await k.press('v');await k.up('Control')}else await k.type(v)};
 await p.select(field('model'),'s3-pro-free');
 for(const paste of [false,true])for(const v of ['abc','1e','0','9','-1','1.5','']){
 if(!v&&paste)continue;
 await type('8');await click(save);await p.waitForFunction(async()=> (await speechService.getConfig()).provider.concurrency===8);
 await type(v,paste);const state=await p.$eval(input,x=>({value:x.value,badInput:x.validity.badInput,valid:x.checkValidity(),before:submits}));await click(save);
 const submitted=await p.evaluate(()=>submits);await reopen();const reopened=await p.$eval(input,x=>x.value);log({paste,v,...state,submitted:submitted-state.before,reopened});
 if(!process.env.BASELINE) assert.equal(reopened,v?'8':'');assert.equal(submitted-state.before,Number(state.valid));
 }
 const price=()=>p.evaluate(()=>({label:document.querySelector('#speech-config-form [name=model]').selectedOptions[0].text,price:document.querySelector('#speech-price').innerText,route:document.querySelector('#speech-scene-d3').checked,overflow:document.querySelector('#speech-config-form').scrollWidth-document.querySelector('#speech-config-form').clientWidth}));
 const off=await price();log(off);await click('#speech-scene-d3');const on=await price();log(on);
 const models=()=>p.$eval(field('model'),x=>[...x.options].map(option=>option.value));
 const selected=()=>p.$eval(field('model'),x=>x.value);
 const checkMcp=async()=>{
  assert.deepEqual(await models(),['s3-pro','drama-3']);
  assert.equal(await selected(),'s3-pro');
 };
 assert.deepEqual(await models(),['s3-pro','s3-pro-free','drama-3']);
 await p.select(field('channel'),'mcp');await checkMcp();
 await p.select(field('channel'),'api');assert.equal(await selected(),'s3-pro-free');
 await p.select(field('channel'),'mcp');await checkMcp();
 const mcp=await price();log(mcp);await click(field('acceptMcp'));await click(save);
 await p.waitForFunction(()=>document.querySelector('#speech-status').textContent);
 const result=await p.evaluate(async()=>({connected:fishMcp.connected(),saved:(await speechService.getConfig()).provider.channel,status:document.querySelector('#speech-status').textContent}));log(result);
 if(process.env.BASELINE)return;
 assert.match(off.price,/\$0/);assert.match(on.price,/付费 Drama 3/);assert.doesNotMatch(mcp.label,/免费|\$/);assert.match(mcp.label,/积分/);assert.equal(result.saved,'api');assert.match(result.status,/登录/);
 await p.evaluate(()=>{fishMcp.connected=()=>true});await click(field('acceptMcp'));await click(save);
 await p.waitForFunction(()=>document.querySelector('#speech-status').textContent.includes('确认网页积分'));
 await click(field('acceptMcp'));await click(save);await p.waitForFunction(async()=> (await speechService.getConfig()).provider.channel==='mcp');await reopen();
 await p.setViewport({width:390,height:844});const mobile=await price();log(mobile);assert.equal(mobile.overflow,0);assert.equal(mobile.route,true);
 await p.evaluate(()=>{fishMcp.connected=()=>false;dispatchEvent(new Event('fish-auth-change'));fishMcp.connected=()=>true;dispatchEvent(new Event('fish-auth-change'))});
 const accepted=await p.$eval(field('acceptMcp'),x=>x.checked);log({acceptedAfterSwitch:accepted});
 await p.select(field('channel'),'api');assert.match((await price()).label,/免费/);assert.ok(await p.$eval(field('apiKey'),x=>x.value==='fixture'));
 await p.select(field('model'),'drama-3');const d3=await price();log(d3,await p.evaluate(()=>new Date().toISOString()));
 if(!process.env.PROBE){assert.equal(accepted,false);assert.doesNotMatch(d3.label,/\$/)}
 await p.select(field('channel'),'mcp');assert.equal(await p.$eval(field('acceptMcp'),x=>x.checked),false);
 await checkMcp();
 await p.select(field('model'),'drama-3');
 await p.select(field('channel'),'api');assert.equal(await selected(),'drama-3');
 await p.select(field('channel'),'mcp');assert.equal(await selected(),'drama-3');
 await p.evaluate(()=>speechService.saveConfig({provider:{kind:'fish-drama3',channel:'mcp',model:'s3-pro-free'}}).then(()=>undefined));
 await reopen();await checkMcp();
 await p.select(field('channel'),'api');assert.equal(await selected(),'s3-pro-free');
 log('MCP 隐藏 Free、旧配置、渠道切换和保存重开验证通过');
});
