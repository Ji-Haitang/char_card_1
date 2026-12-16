/* 天山派侧景。以 288 × 96 的像素底稿绘制，透明处直接露出正文底色。 */
(() => {
    'use strict';
    const { round, sin, cos, abs, max, min } = Math;
    const colors = {
        winter: ['#a2a6a4','#595c61','#e6e5df'],
        spring: ['#8b857b','#585154','#e0bcb5'],
        summer: ['#798579','#404d49','#dce1b4'],
        autumn: ['#b29978','#63544a','#d7aa74']
    };
    const width = 288, height = 96;
    function sheet() {
        const c = document.createElement('canvas');
        c.width = width; c.height = height;
        return c;
    }
    function paint(g) {
        function dot(x,y,color,w=1,h=1) {
            g.fillStyle=color;
            g.fillRect(round(x),round(y),w,h);
        }
        function stroke(x,y,u,v,color) {
            const n=max(1,abs(u-x),abs(v-y));
            for(let i=0;i<=n;i++) dot(x+(u-x)*i/n,y+(v-y)*i/n,color);
        }
        function light(x,y,r,color) {
            const l=g.createRadialGradient(x,y,0,x,y,r);
            l.addColorStop(0,color); l.addColorStop(1,'transparent');
            dot(x-r,y-r,l,2*r,2*r);
        }
        return {dot,stroke,light};
    }
    function drawPass(season,night) {
        const back=sheet(), g=back.getContext('2d'), {dot,stroke,light}=paint(g);
        const [rim,rock,petal]=colors[season], ink='#0c0c0e', bark='#222224';
        let seed=198;
        const random=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296;
﻿        const lamps=[];
        // 三道山脊，地图右侧的后山吊桥藏在议事厅后面。
        light(164,62,63,night?'#92959945':'#e8dbc95c');
        light(66,75,46,'#c3bfb838');
        function peak(cx,top,span) {
            for(let i=-span;i<=span;i++) {
                const y=round(top+(height-top)*abs(i/span)**1.56+random()*2+sin(i*.8)*1.4);
                if(y>=height) continue;
                dot(cx+i,y,i<0?'#262629':'#19191c',1,height-y);
                if(i<0) stroke(cx+i,y,cx+i-3,y+random()*16,rock+'61');
                if(random()>.58) dot(cx+i,y,rim+'58');
            }
        }
        for(const p of [[21,50,15],[59,33,23],[74,46,19],[128,29,28],[145,39,24],[168,20,23],[187,34,17],[206,25,18],[271,19,19]]) peak(...p);
        for(let x=0;x<78;x++) {
            const y=round(31+sin(x/78*Math.PI)*12-x*.06);
            dot(193+x,y,'#111114',1,2);
            if(x%9===0) dot(193+x,y-4,'#222224',1,5);
            dot(193+x,y-4,'#141418');
        }
        const fog=g.createLinearGradient(0,30,0,83);
        fog.addColorStop(0,'#88838000'); fog.addColorStop(1,night?'#9a9d9e46':'#cfcbc056');
        dot(0,30,fog,width,66);
        function pine(x,y,size) {
            stroke(x,y,x-2,y-size,ink);
            for(let i=2;i<size*.9;i+=2) {
                const sign=i%4===0?1:-1, start=y-size+i, len=round(1+i*(.22+random()*.32));
                for(let n=0;n<=len;n++) {
                    const u=x-2+sign*n, v=start+round(2*sin(n/len*2.6));
                    dot(u,v,ink,1,2+round(random()*2));
                    if(n>0) dot(u,v-round(random()*2),random()>.5?rock:bark,2);
                    if(random()>.64) dot(u,v-2,season==='winter'?rim:rock,2);
                }
            }
        }
        function plum(x,y) {
            stroke(x,y,x-3,y-8,ink);
            for(const [dx,dy] of [[-10,-9],[-7,-14],[1,-16],[6,-11],[10,-12]]) {
                stroke(x-3,y-8,x+dx,y+dy,ink);
                for(let n=0;n<15;n++) {
                    const a=x+dx+round(random()*6-3), b=y+dy+round(random()*4-2);
                    if(season!=='winter'||n<4) dot(a,b,n%4?rock:petal,2);
                }
            }
        }
        // 石阶自左向右登高。台基下留纵向岩缝，台面用断续的浅色压顶。
        function terrace(x,end,y,steps=0) {
            for(let i=x;i<=end;i++) {
                const v=y-Math.floor(steps*(i-x)/(end-x));
                dot(i,v,ink,1,height-v);
                if(random()>.4) stroke(i,v+3,i-4,v+random()*18,bark);
                dot(i,v,random()>.16?rim:rock);dot(i,v+2,'#393838');
                if(i%7) dot(i,v+4,rock+'88');
                if(steps && i%4===0) dot(i,v-1,rock,3);
            }
        }
        terrace(0,22,95,12);terrace(22,68,83);terrace(68,84,83,9);
        terrace(84,162,74);terrace(162,184,74,12);terrace(184,192,62);
        terrace(192,215,62,16);terrace(215,264,46);terrace(265,287,46,-29);
        // 山门开放，中段藏经阁叠檐，议事厅面阔五间。屋脊与滴水檐各有曲率。
        function roof(cx,y,r,h) {
            for(let i=-r;i<=r;i++) {
                const u=abs(i)/r, lip=y-round(4*u**5), ridge=y-h+round(max(0,u-.48)*1.92*(h-4));
                dot(cx+i,ridge,ink,1,lip-ridge+3);
                dot(cx+i,ridge+1,i%3?'#242528':'#3e4042',1,lip-ridge);
                dot(cx+i,ridge,u<.51?rim:rock);
                dot(cx+i,lip,i%4===0?rim:rock);
                if(i%4===0) dot(cx+i,lip+2,'#5b5853');
            }
            for(const s of [-1,1]) {
                const fin=cx+s*round(r*.48);
                stroke(fin,y-h,fin+s*2,y-h-2,rim);
                dot(fin+s*2,y-h-3,rim);dot(cx+s*r,y-6,rim,1,2);
            }
        }
        function hall(x,y,r,stories,high=8) {
            for(let f=0;f<stories;f++) {
                const span=r-3*f, base=y-f*(high+5);
                dot(x-span,base-high-3,ink,2*span+1,high+3);
                for(let j=-span+2;j<span-2;j+=4) {
                    const lit=random()>.65;
                    dot(x+j,base-high+1,lit?(night?'#b48a58':'#84705a'):'#41403d',3,high-3);
                    dot(x+j+1,base-high+1,bark,1,high-3);dot(x+j,base-4,bark,3);
                }
                dot(x-span-1,base-1,rock,2*span+3);
                roof(x,base-high-2,span+5,high);
            }
        }
        // 山门两侧廊庑和门前灯笼。
        pine(14,89,23); pine(59,83,19);
        for(const s of [-1,1]) {
            const x=38+s*10;
            hall(38+s*17,83,5,1,6);
            dot(x-1,64,ink,3,19);dot(x-2,80,rock,5,3);
            stroke(x,72,38+s*5,67,bark);lamps.push([x-s*3,73]);
        }
        roof(38,65,16,8);dot(32,66,ink,13,5);dot(33,66,rock,11);
        for(let j=-3;j<=3;j+=3) dot(38+j,68,rim,1,2);
        pine(75,77,24); hall(96,74,12,3,7); hall(122,74,10,1,6);
        plum(137,74); pine(216,47,19); pine(267,51,24);
        // 弟子房、演武坪旗杆，石栏延伸至正殿。
        hall(161,62,14,1,8);hall(185,61,10,2,7);
        for(const x of [143,156,218,256]) {
            const y=x<160?74:46;
            dot(x,y-16,ink,1,16);dot(x,y-17,rim);
            dot(x+1,y-15,'#64453b',4,9);dot(x+2,y-13,'#b39770',1,4);
        }
        for(let j=0;j<22;j++) {
            const y=round(62-j*.7);dot(193+j,y-6,rock);
            if(j%5===0) dot(193+j,y-6,bark,1,6);
        }
        hall(237,46,17,2,10);dot(233,36,ink,9,10);dot(233,36,rock,9);
        for(let j=0;j<4;j++) dot(232-j,44+j*2,rock,11+j*2);
        plum(262,49);pine(279,66,19);
        lamps.push([85,69],[122,70],[179,56],[224,40],[250,40]);
        g.globalCompositeOperation='destination-in';
        const fade=g.createLinearGradient(0,0,width,0);
        fade.addColorStop(0,'transparent');fade.addColorStop(.09,'black');
        fade.addColorStop(.92,'black');fade.addColorStop(1,'transparent');
        dot(0,0,fade,width,height);
        return (ctx,time)=>{
            const brush=paint(ctx);
            ctx.clearRect(0,0,width,height);ctx.drawImage(back,0,0);
            for(const [x,y] of lamps) {
                const flicker=sin(time*2+x)*.09+.58;
                brush.light(x,y,night?10:6,`rgba(251,177,91,${night?flicker:.28})`);
                brush.dot(x,y-1,'#e7bd82',1,3);brush.dot(x,y,'#fff5ca');
            }
            for(let i=0;i<10;i++) {
                const x=24+((i*47+time*(1+i*.22))%218);
                brush.dot(x,75+i*2,'#e3e1d312',12+i*2);
            }
            for(let i=0;i<23;i++) {
                const x=14+(i*47+time*2)%254+sin(time+i)*2;
                const y=season==='summer'?61+cos(time+i)*7:(i*31+time*(2+i%4))%92;
                brush.dot(x,y,petal+(i%2?'70':'40'));
            }
        };
    }
    const body=document.body, story=document.querySelector('.story-area');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let stop;
    function sync() {
        const active=body.classList.contains('ui-style-pixel') && !document.hidden;
        if (!active) { if(stop) stop(); stop=null; return; }
        if(stop || !story) return;
        const art=sheet(), ctx=art.getContext('2d');
        art.className='px-river'; art.setAttribute('aria-hidden','true'); story.append(art);
        const text=story.querySelector('#story-text'), foot=story.querySelector('.free-action-container');
        const line=story.querySelector('.stage-line p');
        const range=document.createRange();
        let key='', draw, timer, raf;
        // 按实际排版的文字行判断避让，短句不占用气泡右侧的空白。
        function overlaps(stage) {
            if(!art.clientHeight) return true;
            const bounds=art.getBoundingClientRect();
            if(!stage) return text && text.getBoundingClientRect().bottom+12>bounds.top;
            if(!line) return false;
            range.selectNodeContents(line);
            return Array.from(range.getClientRects()).some(rect=>rect.right+6>bounds.left && rect.bottom>bounds.top);
        }
        function tick() {
            const season=typeof seasonStatus==='string' && Object.hasOwn(colors,seasonStatus)?seasonStatus:'winter';
            const night=typeof dayNightStatus!=='undefined' && dayNightStatus==='night';
            const stage=story.classList.contains('stage-bubble');
            const inset=!stage && foot && foot.offsetHeight ? max(0,story.clientHeight-foot.offsetTop) : 0;
            if(art.style.bottom!==inset+'px') art.style.bottom=inset+'px';
            const covered=overlaps(stage);
            art.classList.toggle('px-covered',Boolean(covered));
            const next=[season,night,reduced.matches].join('-');
            const changed=key!==next;
            if(changed) {
                key=next;draw=drawPass(season,night);
                body.dataset.pxLight=night?'night':'day';body.dataset.pxSeason=season;
            }
            if(changed || (!covered && !reduced.matches && art.clientHeight)) draw(ctx,reduced.matches?0:performance.now()/1000);
            timer=setTimeout(()=>{raf=requestAnimationFrame(tick);},reduced.matches||covered?300:120);
        }
        stop=()=>{
            clearTimeout(timer);cancelAnimationFrame(raf);art.remove();
            delete body.dataset.pxLight; delete body.dataset.pxSeason;
        };
        tick();
    }
    new MutationObserver(sync).observe(body,{attributes:true,attributeFilter:['class']});
    document.addEventListener('visibilitychange',sync);
    sync();
})();
