import {readFileSync} from 'node:fs';
for(const file of process.argv.slice(2)){
 const rows=readFileSync(file,'utf8').trim().split(/\r?\n/).map(JSON.parse);
 for(const {mode,requests,events,sameProcess} of rows){
 const list=t=>events.filter(e=>e.type===t),at=t=>list(t)[0]?.ms;
 console.log(JSON.stringify({file,mode,sameProcess,requests:requests.length,saved:at('save'),unlocked:at('unlocked'),visibility:list('visibility').map(e=>[e.ms,e.hidden]),response:list('response').map(e=>[e.n,e.ms]),complete:events.find(e=>e.phase==='complete')?.ms,playing:list('playing').map(e=>[e.n,e.ms]),ended:list('ended').map(e=>e.time),resumed:list('resumed')[0],last:events.at(-1)}));
 }
}
