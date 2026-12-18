// Run from project root: node fish-web-local.mjs. No login data or audio is written to disk.
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import {extname} from 'node:path';
import {pathToFileURL} from 'node:url';
const types={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.mp3':'audio/mpeg','.ogg':'audio/ogg','.woff2':'font/woff2','.mp4':'video/mp4'};
const tools=new Set(['list_speech_history','get_credit_balance','get_speech','text_to_speech']);
const methods=new Set(['initialize','notifications/initialized','tools/list']);
async function relay(req,res,fetchUpstream){
    if(req.headers.origin!=='http://'+req.headers.host || req.headers['content-type']!=='application/json')return res.writeHead(403).end();
    const parts=[]; let size=0;
    for await(const chunk of req){
        size+=chunk.length;
        if(size>65536)return res.writeHead(413).end();
        parts.push(chunk);
    }
    let payload;
    try{payload=JSON.parse(Buffer.concat(parts).toString())}catch{return res.writeHead(400).end()}
    const audio=req.url==='/_fish/audio';
    const headers={};
    let target='https://api.fish.audio/mcp';
    if(audio){
        let url;
        try{url=new URL(payload.url)}catch{return res.writeHead(400).end()}
        if(url.origin!=='https://platform.r2.fish.audio'||url.username||url.password)return res.writeHead(403).end();
        target=url.href;
    }else{
        if(payload?.jsonrpc!=='2.0'||!(methods.has(payload.method)||(payload.method==='tools/call'&&tools.has(payload.params?.name))))return res.writeHead(403).end();
        if(!/^Bearer \S+$/.test(req.headers.authorization||''))return res.writeHead(401).end();
        headers.accept='application/json, text/event-stream';
        headers['content-type']='application/json';
        for(const key of ['authorization','mcp-session-id','mcp-protocol-version'])if(req.headers[key])headers[key]=req.headers[key];
    }
    const ctrl=new AbortController();
    res.on('close',()=>ctrl.abort());
    const timer=setTimeout(()=>ctrl.abort(),175000);
    try{
        const upstream=await fetchUpstream(target,{method:audio?'GET':'POST',headers,redirect:'error',signal:ctrl.signal,body:audio?undefined:JSON.stringify(payload)});
        const type=upstream.headers.get('content-type')||'';
        res.setHeader('Content-Type',audio?'audio/mpeg':type.includes('text/event-stream')?'text/event-stream':'application/json');
        if(!audio)for(const key of ['mcp-session-id','retry-after'])if(upstream.headers.has(key))res.setHeader(key,upstream.headers.get(key));
        res.writeHead(upstream.status);
        let bytes=0;
        if(upstream.body)for await(const chunk of upstream.body){
            bytes+=chunk.length;
            if(bytes>(audio?16:4)*1024*1024)return res.destroy();
            res.write(chunk);
        }
        res.end();
    }catch{if(res.headersSent)res.destroy();else res.writeHead(502).end()}
    finally{clearTimeout(timer)}
}
export function localServer(fetchUpstream=fetch){
    return createServer(async(req,res)=>{
        res.setHeader('Cache-Control','no-store');
        res.setHeader('X-Content-Type-Options','nosniff');
        res.setHeader('Referrer-Policy','no-referrer');
        try{
            if(req.headers.host!=='127.0.0.1:'+req.socket.localPort)return res.writeHead(403).end();
            if(req.method==='POST'&&['/_fish/mcp','/_fish/audio'].includes(req.url))return await relay(req,res,fetchUpstream);
            if(!['HEAD','GET'].includes(req.method))return res.writeHead(405).end();
            const p=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
            if(/[\\:\x00]/.test(p)||p.split('/').some(x=>x.startsWith('.'))||!/^\/(?:(?:module|assets|ui|img|bgm|music|worker|tools)\/|[\w-]+\.(?:html|css)$)/.test(p))throw Error();
            const f='.'+p;const st=await stat(f);if(!st.isFile())throw Error();
            res.setHeader('Content-Type',types[extname(f)]||'application/octet-stream');
            if(p==='/start-screen-noST.html'||p==='/index.html'){
                const html=await readFile(f,'utf8');
                return res.end(html.replace(/<head>/i,'<head><meta name="fish-local-relay" content="enabled">'));
            }
            res.setHeader('Content-Length',st.size);
            if(req.method==='HEAD')return res.end();createReadStream(f).on('error',()=>res.destroy()).pipe(res);
        }catch{if(!res.headersSent)res.writeHead(404).end();else res.destroy()}
    });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
    localServer().listen(8086,'127.0.0.1',()=>console.log('http://127.0.0.1:8086/start-screen-noST.html'));
}
