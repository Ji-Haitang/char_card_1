// Explicitly opt in with an ADB-forwarded game WebView port. Never enumerate other apps.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
export const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8'}).trim();
export async function connect(){
 const pid=adb('shell','pidof','com.jihaitang.jxz');assert.match(pid,/^\d+$/);
 const own=process.env.TTS_DEVICE_PORT==='auto';
 const port=Number(own?adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid):process.env.TTS_DEVICE_PORT);assert.ok(port>0&&port<65536);
 assert.ok(adb('forward','--list').includes(`tcp:${port} localabstract:webview_devtools_remote_${pid}`));
 const targets=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
 const target=targets.find(t=>t.url==='https://localhost/'&&t.type==='page');assert.ok(target);
 const ws=new WebSocket(target.webSocketDebuggerUrl);await once(ws,'open');let id=0;
 const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(!pending.has(m.id))return;const fn=pending.get(m.id);pending.delete(m.id);fn(m)};
 function call(method,params={}){return new Promise((ok,no)=>{const n=++id,timer=setTimeout(()=>no(Error(method+' timeout')),35000);pending.set(n,m=>{clearTimeout(timer);if(m.error)no(Error(m.error.message));else ok(m.result)});ws.send(JSON.stringify({id:n,method,params}))})}
 const evaluate=async(fn,...args)=>{const result=await call('Runtime.evaluate',{expression:`(${fn})(${args.map(a=>JSON.stringify(a)).join(',')})`,returnByValue:true,awaitPromise:true,userGesture:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description?.split('\n')[0]||'device evaluation error');return result.result.value};
 return {evaluate,call,close(){ws.close();if(own)adb('forward','--remove',`tcp:${port}`)},pid};
}
export async function loopback(handler){
 const server=createServer(handler);server.listen(0,'127.0.0.1');await once(server,'listening');
 const port=server.address().port,key=`tcp:${port}`;
 try{adb('reverse','--no-rebind',key,key)}catch(e){server.close();throw e}
 return {url:`http://127.0.0.1:${port}`,close(){server.closeAllConnections();server.close();adb('reverse','--remove',key)}};
}
export function tones(){return JSON.parse(execFileSync('python',['-c',`import io,json,base64,numpy as np,soundfile as sf
t=np.arange(14400)/24000
out=[]
for hz in [330,440,550,660]:
 b=io.BytesIO();sf.write(b,0.025*np.sin(2*np.pi*hz*t),24000,format='MP3');out.append(base64.b64encode(b.getvalue()).decode())
print(json.dumps(out))`],{encoding:'utf8'}))}
