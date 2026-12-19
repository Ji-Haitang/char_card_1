import {connect,loopback,tones} from './tts-device-support.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const data=tones(),hash=data.map(b=>createHash('sha256').update(Buffer.from(b,'base64')).digest('hex'));
const requests=[];
const local=await loopback(async(req,res)=>{
 if(req.url!=='/mock'||req.method!=='POST'){res.writeHead(404).end();return}
 let body='';for await(const b of req)body+=b;
 const n=Number(JSON.parse(body).text.match(/QA(\d)/)?.[1]);requests.push({n,model:req.headers.model});
 if(!n||n>4){res.writeHead(400).end();return}
 const audio=Buffer.from(data[n-1],'base64');
 res.writeHead(200,{'content-type':'audio/mpeg','content-length':audio.length});res.end(audio);
});
let d;
try{
 d=await connect();
 const result=await d.evaluate(async(url,data)=>{
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)||!illustrationHttp.nativeAvailable())throw Error('No local bridge');
  const events=[],start=performance.now(),note=(name,extra={})=>events.push({name,ms:Math.round(performance.now()-start),...extra});
  const platform=Capacitor.getPlatform(),mode=speechTransport.describe().mode;
  // Exercise the packaged adapter with an isolated, fixed loopback endpoint. No changes to the live game globals.
  const path=[...document.scripts].find(s=>s.src.includes('/speech/provider.js')).src;
  if(new URL(path).origin!==location.origin)throw Error('unexpected script');
  const source=await (await fetch(path)).text();
  const src=source.replaceAll('https://api.fish.audio/v1/tts',url+'/mock');
  if(src===source)throw Error('unexpected provider source');
  const route=Function('illustrationHttp',src+';return speechTransport.capture()')({nativeAvailable:()=>true,fetchLike:(_url,options,limits)=>illustrationHttp.fetchLike(url+'/mock',options,limits)});
  if(route.mode!=='android-native')throw Error('not native');
  const synth=(n,transport)=>speechDrama3.synthesize({kind:'fish-drama3',channel:'api',model:'s3-pro-free',apiKey:'local-fixture',speed:1},{text:'QA'+n,voice:{kind:'fish-drama3',referenceId:'public-D'}},{fetch:transport});
  let pathUsed='native-loopback';
  for(let n=1;n<=4;n++){
    let result;
    if(pathUsed==='native-loopback')try{result=await synth(n,(_url,o)=>route.fetch(url+'/mock',o))}catch(e){note('native-failed',{code:e.code||e.name});pathUsed='in-memory'}
    if(pathUsed==='in-memory')result=await synth(n,async(_u,o)=>{if(new Headers(o.headers).get('model')!=='s3-pro-free')throw Error('model mismatch');return new Response(Uint8Array.from(atob(data[n-1]),c=>c.charCodeAt(0)),{headers:{'content-type':'audio/mpeg'}})});
    const buf=await result.blob.arrayBuffer(),sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),b=>b.toString(16).padStart(2,'0')).join('');
    const duration=(await new OfflineAudioContext(1,1,24000).decodeAudioData(buf)).duration;
    note('decoded',{n,sha,duration});const src=URL.createObjectURL(result.blob),audio=new Audio(src);audio.volume=.06;
    try{const end=new Promise((ok,no)=>{audio.onplaying=()=>note('playing',{n});audio.onended=()=>{note('ended',{n,time:audio.currentTime});ok()};audio.onerror=()=>no(Error('media error'))});await audio.play();await end}finally{audio.pause();audio.removeAttribute('src');audio.load();URL.revokeObjectURL(src)}
  }
  return {platform,mode,pathUsed,events};
 },local.url,data);
 console.log(JSON.stringify({...result,requests}));
 assert.deepEqual(result.events.filter(e=>e.name==='decoded').map(e=>e.sha),hash);
 assert.deepEqual(result.events.filter(e=>e.name==='playing').map(e=>e.n),[1,2,3,4]);
 assert.deepEqual(result.events.filter(e=>e.name==='ended'&&e.time>0).map(e=>e.n),[1,2,3,4]);
 if(result.pathUsed==='native-loopback')assert.deepEqual(requests,[1,2,3,4].map(n=>({n,model:'s3-pro-free'})));
}finally{d?.close();local.close()}
