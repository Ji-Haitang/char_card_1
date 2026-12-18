/* 天山派侧景。以 288 × 96 的像素底稿绘制，透明处直接露出正文底色。 */
(() => {
    'use strict';
    const { round, sin, cos, abs, max, min } = Math;
    // 檐线、岩壁、飘落物、树冠亮部、树冠暗部、白昼山岚。
    const colors = {
        winter: ['#dceaf4','#63829a','#f4fbff','#deefff','#708da9','#b5d7ec'],
        spring: ['#cebbab','#627465','#ffc3d3','#f5a6bb','#994e6c','#ffdac4'],
        summer: ['#a4c7ad','#427567','#effc91','#82b958','#23664e','#94e5d6'],
        autumn: ['#e6ba79','#99603f','#ffbc55','#f99838','#ad3920','#ffb460']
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
        const [rim,rock,petal,leaf,shade,haze]=colors[season], ink='#0c0c0e', bark='#222224';
        let seed=198;
        const random=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296;
        const lamps=[];
        // 三道山脊，地图右侧的后山吊桥藏在议事厅后面。
        const snow=season==='winter';
        light(99,48,86,night?'#375891aa':haze+'cc');
        light(195,57,86,night?'#203454aa':haze+'91');
        // 用像素圆切出月牙，保留正文底色与远山之间的透明过渡。
        const sky=night?'#dbeeff':'#fff2bd';
        light(68,21,24,night?'#86b9ff52':'#ffd39380');
        for(let y=-9;y<=9;y++) for(let x=-9;x<=9;x++) {
            if(x*x+y*y>81 || (night && (x-4)**2+(y+3)**2<72)) continue;
            dot(68+x,21+y,night?sky:y<3?sky:'#ffbf72');
        }
        if(night) {
            for(let i=0;i<31;i++) {
                const x=22+(i*79)%240, y=5+(i*13)%34;
                dot(x,y,i%3?'#b0cbec80':sky);
                if(i%9===1) {dot(x-1,y,'#acd6ff88',3);dot(x,y-1,'#acd6ff88',1,3);}
            }
        } else {
            for(const [x,y,w] of [[27,24,34],[43,26,31],[72,18,28],[112,23,39],[137,15,25],[175,17,38]]) {
                dot(x,y,haze+'a0',w);dot(x+6,y-1,haze+'88',w/2|0);dot(x+12,y-2,sky+'85',8);
            }
        }
        function peak(cx,top,span) {
            for(let i=-span;i<=span;i++) {
                const y=round(top+(height-top)*abs(i/span)**1.56+random()*2+sin(i*.8)*1.4);
                if(y>=height) continue;
                dot(cx+i,y,night?(i<0?'#243450':'#131b2b'):(i<0?rock:'#282930'),1,height-y);
                if(snow && y<top+7+sin(i)*2) dot(cx+i,y,night?'#8daac9':'#d4e7f4',1,3+abs(i%4));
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
        fog.addColorStop(0,'#88838000'); fog.addColorStop(1,night?'#6a96cb42':haze+'85');
        dot(0,30,fog,width,66);
        function pine(x,y,size) {
            stroke(x,y,x-2,y-size,ink);
            for(let i=2;i<size*.9;i+=2) {
                const sign=i%4===0?1:-1, start=y-size+i, len=round(1+i*(.22+random()*.32));
                for(let n=0;n<=len;n++) {
                    const u=x-2+sign*n, v=start+round(2*sin(n/len*2.6));
                    dot(u,v,ink,1,2+round(random()*2));
                    if(n>0) dot(u,v-round(random()*2),random()>.5?rock:bark,2);
                    if(random()>.64) dot(u,v-2,snow?rim:season==='summer'?leaf:rock,2,snow?2:1);
                }
            }
        }
        function plum(x,y) {
            stroke(x,y,x-3,y-8,ink);
            for(const [dx,dy] of [[-10,-9],[-7,-14],[1,-16],[6,-11],[10,-12]]) {
                stroke(x-3,y-8,x+dx,y+dy,ink);
                for(let n=0;n<15;n++) {
                    const a=x+dx+round(random()*6-3), b=y+dy+round(random()*4-2);
                    if(snow) { if(n<6) dot(a,b-1,rim,2); }
                    else dot(a,b,n%3?shade:leaf,3,2);
                    if(!snow && n>9) dot(a,b-2,n%3?leaf:petal,2,2);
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
                if(snow) {
                    dot(cx+i,ridge-1,rim,1,2);
                    dot(cx+i,lip-1,night?'#aec7dc':rim,1,2);
                }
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
                    const lit=random()>.38;
                    dot(x+j,base-high+1,night?(lit?'#ffb45d':'#354059'):'#555351',3,high-3);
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
        plum(66,83); plum(207,54);
        if(night) { g.globalCompositeOperation='source-atop'; dot(0,0,'#0b17432b',width,height); }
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
                if(!night) {brush.dot(x-1,y-1,'#ab5036',2,3);continue;}
                const flicker=sin(time*2+x)*.09+.58;
                brush.light(x,y,13,`rgba(251,177,91,${flicker})`);
                brush.dot(x,y-1,'#e7bd82',1,3);brush.dot(x,y,'#fff5ca');
            }
            for(let i=0;i<10;i++) {
                const x=24+((i*47+time*(1+i*.22))%218);
                brush.dot(x,75+i*2,'#e3e1d312',12+i*2);
            }
            for(let i=0;i<(snow?52:26);i++) {
                const x=14+(i*47+time*2)%254+sin(time+i)*2;
                const y=season==='summer'?61+cos(time+i)*7:(i*31+time*(2+i%4))%92;
                if(season==='summer' && night) brush.light(x,y,4,'#d8ff6380');
                brush.dot(x,y,petal+(i%2?'ca':'85'),i%3?1:2);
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
        // Both bubbles borrow one animated canvas. Reparent when the stream starts,
        // switches to full prose, rotates away, or hands back to the reader.
        let host=story, line=story.querySelector('.stage-line p');
        function moveArt() {
            const next=document.querySelector('#stream-mask .stage-wait-pages') || story;
            if(next===host) return;
            host=next;
            line=host.querySelector('.stage-line p');
            host.append(art);
            art.style.removeProperty('--river-foot');
        }
        // 只在等待时观察遮罩，避免正常演出或地图更新触发布局查询。
        const observer=new MutationObserver(moveArt);
        function watchMask() {
            observer.disconnect();
            const mask=document.getElementById('stream-mask');
            if(mask && body.classList.contains('stage-turn-wait')) observer.observe(mask,{childList:true,subtree:true});
            moveArt();
        }
        const modeObserver=new MutationObserver(watchMask);
        modeObserver.observe(body,{attributes:true,attributeFilter:['class']});
        watchMask();
        const range=document.createRange();
        let key='', draw, timer, raf, lastMask='';
        // 只测正文文本节点，避免块级盒子把短行末尾的空白也算进去。
        function proseRects(stage) {
            if(stage || !text || !art.clientHeight) return [];
            const box=art.getBoundingClientRect();
            if(!box.width || text.getBoundingClientRect().bottom<box.top) return [];
            const sx=width/box.width, sy=height/box.height, rects=[];
            const nodes=document.createTreeWalker(text,NodeFilter.SHOW_TEXT);
            for(let node=nodes.nextNode();node;node=nodes.nextNode()) {
                if(!node.data.trim() || node.parentElement.closest('.story-dialogue-row')) continue;
                range.selectNodeContents(node);
                for(const r of range.getClientRects()) {
                    if(!r.width || r.bottom<=box.top || r.top>=box.bottom || r.right<=box.left || r.left>=box.right) continue;
                    rects.push([round((r.left-box.left)*sx),round((r.top-box.top)*sy),round(r.width*sx),round(r.height*sy)]);
                }
            }
            return rects;
        }
        const shade=sheet(), brush=shade.getContext('2d');
        function soften(rects,mask) {
            if(mask!==lastMask) {
                brush.clearRect(0,0,width,height);
                brush.filter='blur(5px)';
                brush.beginPath();
                for(const [x,y,w,h] of rects) brush.rect(x-7,y-5,w+14,h+10);
                brush.fill();
            }
            ctx.save();
            ctx.globalCompositeOperation='destination-out';
            ctx.globalAlpha=.84;
            ctx.drawImage(shade,0,0);
            ctx.restore();
        }
        // 按实际排版的文字行判断避让，短句不占用气泡右侧的空白。
        function overlaps(stage) {
            if(!art.clientHeight) return true;
            const bounds=art.getBoundingClientRect();
            if(!stage) return text && text.getBoundingClientRect().bottom+12>bounds.top;
            if(!line) return false;
            range.selectNodeContents(line);
            return Array.from(range.getClientRects()).some(rect=>rect.right+6>bounds.left && rect.bottom>bounds.top && rect.top<bounds.bottom);
        }
        function tick() {
            const season=typeof seasonStatus==='string' && Object.hasOwn(colors,seasonStatus)?seasonStatus:'winter';
            const night=typeof dayNightStatus!=='undefined' && dayNightStatus==='night';
            const stage=host!==story || story.classList.contains('stage-bubble');
            const inset=!stage && foot && foot.offsetHeight ? max(0,story.clientHeight-foot.offsetTop) : 0;
            const bottom=inset ? inset+'px' : '';
            if(art.style.getPropertyValue('--river-foot')!==bottom) art.style.setProperty('--river-foot',bottom);
            const covered=overlaps(stage);
            art.classList.toggle('px-covered',Boolean(covered));
            const next=[season,night,reduced.matches].join('-');
            const changed=key!==next;
            if(changed) {
                key=next;draw=drawPass(season,night);
                body.dataset.pxLight=night?'night':'day';body.dataset.pxSeason=season;
            }
            const rects=covered ? proseRects(stage) : [];
            const mask=rects.join(';');
            if(changed || mask!==lastMask || (!reduced.matches && art.clientHeight)) {
                draw(ctx,reduced.matches?0:performance.now()/1000);
                if(rects.length) soften(rects,mask);
                lastMask=mask;
            }
            timer=setTimeout(()=>{raf=requestAnimationFrame(tick);},reduced.matches||!art.clientHeight?300:120);
        }
        stop=()=>{
            modeObserver.disconnect();observer.disconnect();clearTimeout(timer);cancelAnimationFrame(raf);art.remove();
            delete body.dataset.pxLight; delete body.dataset.pxSeason;
        };
        tick();
    }
    new MutationObserver(sync).observe(body,{attributes:true,attributeFilter:['class']});
    document.addEventListener('visibilitychange',sync);
    sync();
})();
