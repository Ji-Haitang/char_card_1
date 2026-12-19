// Offline TTS suites. Run from repository root; keep each browser suite independent.
import {spawnSync} from 'node:child_process';
import {mkdirSync,openSync,closeSync,writeFileSync,readdirSync} from 'node:fs';
const risks=process.argv.includes('--risks');
const dir=risks?'.scene3d-work/tts-risk-regression':'.scene3d-work/tts-regression';
mkdirSync(dir,{recursive:true});
const results=[];
function run(name,args){
 const fd=openSync(`${dir}/${name}.txt`,'w');
 const start=Date.now();
 const result=spawnSync(process.execPath,args,{stdio:['ignore',fd,fd],timeout:240000});
 closeSync(fd);
 const row={name,args,status:result.status,ms:Date.now()-start,error:result.error?.code};
 results.push(row);console.log(name,row.status,row.ms);
 writeFileSync(`${dir}/results.json`,JSON.stringify(results,null,2));
 if(result.status!==0)process.exitCode=1;
}
const base=['fish-model-selection.unit','fish-model-cache.unit','speech-drama3.unit','speech-parallel-prepare.test','fish-mcp.unit'].map(n=>`tests/${n}.mjs`);
run('baseline',['--test',...base]);
run('extended',['--test',...readdirSync('tests').filter(n=>/(speech|fish|voice|tts-).*\.(test|unit)\.mjs$/.test(n)).map(n=>'tests/'+n).filter(n=>!base.includes(n))]);
for(const name of ['ai-speech-settings','speech-background-rounds','speech-opening-and-special-event','fish-single-model','stage-progressive-order','stage-progressive','stage-voice-preview','portrait-voice-preview','speech-failure-notification','speech-restore-defaults','fish-web-local','fish-web-enable','speech-web','speech-round-scene','voice-route-candidate','opening-music','tts-queue','tts-perf','tts-endurance','tts-settings','tts-play'])run(name,[`tests/${name}.browser.mjs`]);
if(risks)for(const name of ['tts-lifecycle','tts-legacy-pending','tts-account','tts-stress'])run(name,[`tests/${name}.browser.mjs`]);
