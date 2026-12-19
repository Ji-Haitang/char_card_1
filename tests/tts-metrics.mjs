import {readFileSync} from 'node:fs';
const rows=name=>readFileSync(name,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
const archive=name=>new URL(`../开发文档/TTS专项测试-20261219/桌面日志/${name}`,import.meta.url);
for(const r of rows(process.argv[3]||archive('tts-long.jsonl')).filter(r=>r.media))console.log(r.i,r.calls,r.usedSize,r.media.created-r.media.revoked,r.media.live,r.dom.jsEventListeners,r.dom.nodes);
for(const {events} of rows(process.argv[2]||archive('tts-repeat-check.jsonl'))){
 const counts={};for(const e of events)counts[e.type]=(counts[e.type]||0)+1;
 console.log(counts);
 console.table(events.filter(e=>['playing','ended','pause','emptied','at','error','stopped','stop-call'].includes(e.type)).map(e=>({ms:e.ms,type:e.type,clip:e.clip?.n,page:e.page,time:e.time})).slice(-15));
}
