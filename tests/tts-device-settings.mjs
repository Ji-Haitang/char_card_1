import {connect,adb} from './tts-device-support.mjs';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const d=await connect();
try{
 const visible=async sel=>d.evaluate(s=>!!document.querySelector(s)?.offsetWidth,sel);
 const tap=async sel=>{
 const point=await d.evaluate(s=>{const b=document.querySelector(s);if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return b.contains(document.elementFromPoint(x,y))?[x,y]:null},sel);
 if(!point)throw Error('not hittable '+sel);
 await d.call('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point[0],y:point[1]}]});await d.call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 };
 const menu='#start-menu [data-action=apiconfig]',form='#speech-config-form';
 assert.ok(await visible(menu));if(!await visible(form))await tap(menu);
 for(let i=0;i<35&&!await visible(form);i++)await delay(150);
 const info=await d.evaluate(()=>{const f=document.querySelector('#speech-config-form');return {view:[innerWidth,innerHeight],form:!!f?.offsetWidth,overflow:f?f.scrollWidth-f.clientWidth:null,models:f?[...f.elements.namedItem('model').options].map(o=>o.value):[],range:f?[f.elements.namedItem('concurrency').min,f.elements.namedItem('concurrency').max]:[],available:illustrationHttp.nativeAvailable(),bridge:speechTransport.describe().mode,hasSpeechToggle:!!document.querySelector('#sr-enabled')?.offsetWidth,hidden:document.hidden}});
 console.log(JSON.stringify(info));assert.equal(info.form,true);assert.equal(info.overflow,0);assert.ok(info.models.includes('s3-pro-free'));assert.deepEqual(info.range,['1','8']);
 await delay(600);await tap('#api-config-modal .cfg-footer button');await delay(600);assert.ok(!(await visible(form)));assert.ok(await visible(menu));
 console.log('PASS settings open/close without saving');
 const mem=()=>adb('shell','dumpsys','meminfo','com.jihaitang.jxz').match(/TOTAL PSS:\s*(\d+)/)?.[1];
 console.log(JSON.stringify({samePid:d.pid===adb('shell','pidof','com.jihaitang.jxz'),pssKiB:mem(),appErrorCount:adb('logcat','-d','--pid='+d.pid,'-t','5000').split('\n').filter(l=>/FATAL EXCEPTION|ANR in com.jihaitang.jxz|Uncaught (TypeError|ReferenceError|SyntaxError)|Fatal signal/.test(l)).length}));
}finally{d.close()}
