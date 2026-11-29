// Real saves on a new disposable localhost board, with simulated slow responses and a live peer.
const assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',baseline=process.env.WHITEBOARD_BASELINE==='1',count=600;
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-teacher@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token);
    const api=async(path,data)=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+login.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;};
    const pupil=(await api('/api/admin/students',{email:'active-load-'+Date.now(),display_name:'Płynność QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const board=(await api('/api/boards',{owner_id:pupil.id,title:'Pismo i przesuwanie podczas zapisu'})).board,route='/api/boards/'+board.id;
    let index=0;
    await Promise.all(Array.from({length:4},async()=>{while(index<count){const i=index++;await api(route+'/objects',{id:randomUUID(),op_id:randomUUID(),expected_version:0,object:{type:'pen',smooth:true,x:28+i%16*64,y:56+Math.floor(i/16)*28,stroke:2,color:'#202631',points:Array.from({length:48},(_,j)=>[Math.round(j*.85*100)/100,Math.round(Math.sin(j/4+i)*6*100)/100]).flat()}});}}));
    const rect=(await api(route+'/objects',{id:randomUUID(),op_id:randomUUID(),expected_version:0,object:{type:'rect',x:1800,y:100,width:200,height:140,stroke:2,color:'#202631'}})).change;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    try{
        const context=await browser.newContext({viewport:{width:2560,height:1440},deviceScaleFactor:2});
        await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),login.token);
        const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
        if(baseline)for(const file of ['static/whiteboard.js','static/whiteboard-model.js']){
            const body=execFileSync('git',['show','b95c12c7:'+file],{encoding:'utf8'});
            await page.route('**/'+file+'?*',r=>r.fulfill({body,contentType:'application/javascript'}));
        }
        await page.route(base+route+'/objects',async r=>{const response=await r.fetch();await new Promise(resolve=>setTimeout(resolve,150));await r.fulfill({response});});
        await page.route(base+route+'/move',async r=>{const response=await r.fetch();await new Promise(resolve=>setTimeout(resolve,150));await r.fulfill({response});});
        let sequence=0;
        await page.route(base+route+'/live',async r=>{
            const response=await r.fetch(),data=await response.json(),offset=sequence++%20;
            data.frames.push({client_id:'synthetic-load-peer',role:'student',name:'Uczeń QA',updated:Date.now(),pointer:{x:1200,y:350+offset,tool:'pen',color:'#2563eb',drawing:true},draft:{id:'remote-load-draft',complete:false,object:{type:'pen',smooth:true,x:1150,y:300,color:'#2563eb',stroke:2,points:[0,0,30,offset,60,40,90,50+offset]}},view:null});
            await r.fulfill({response,json:data});
        });
        await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(n=>Konva.stages[0]?.find('Path').length>=n&&document.querySelector('#boardApp').dataset.pending==='false',count);
        const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
        await page.evaluate(()=>{
            const layers=Konva.stages[0].getLayers(),originalDraw=Konva.Layer.prototype.draw,originalIndex=Konva.Node.prototype.setZIndex,originalDestroy=Konva.Group.prototype.destroy;
            window.loadMetrics={phase:'',reports:{}};
            const entry=()=>{const m=window.loadMetrics;return m.reports[m.phase];};
            Konva.Layer.prototype.draw=function(...a){const start=performance.now(),result=originalDraw.apply(this,a),m=entry();if(m){m.draws[layers.indexOf(this)]++;m.drawMs.push(performance.now()-start);}return result;};
            Konva.Node.prototype.setZIndex=function(...a){const m=entry();if(m)m.reorders++;return originalIndex.apply(this,a);};
            Konva.Group.prototype.destroy=function(...a){const m=entry();if(m&&this.getAttr('boardType'))m.recreated++;return originalDestroy.apply(this,a);};
            let previous;
            const frame=t=>{const m=entry();if(m&&previous)m.frames.push(t-previous);previous=t;requestAnimationFrame(frame);};requestAnimationFrame(frame);
            window.phase=name=>{loadMetrics.phase=name;loadMetrics.reports[name]={frames:[],drawMs:[],draws:[0,0,0],reorders:0,recreated:0};};
        });
        await page.evaluate(()=>phase('idle'));await page.waitForTimeout(3300);
        await page.evaluate(async()=>{
            phase('writing');const s=Konva.stages[0],content=s.container().querySelector('.konvajs-content'),r=content.getBoundingClientRect();
            const send=(type,x,y)=>content.dispatchEvent(new PointerEvent(type,{pointerId:71,pointerType:'pen',pressure:.6,button:0,buttons:type==='pointerup'?0:1,bubbles:true,cancelable:true,clientX:r.left+x,clientY:r.top+y}));
            for(let n=0;n<8;n++){
                send('pointerdown',1400+n*45,500);
                for(let j=1;j<=8;j++){await new Promise(requestAnimationFrame);for(let k=0;k<4;k++)send('pointermove',1400+n*45+j*3+k/2,500+Math.sin(j/2)*18);}
                send('pointerup',1424+n*45,487);
            }
        });
        await page.locator('#boardApp[data-pending="false"]').waitFor();
        await page.evaluate(()=>{loadMetrics.phase='';});
        await page.locator('[data-tool="select"]').click();
        const screen=async(x,y)=>page.evaluate(({x,y})=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect();return{x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()};},{x,y});
        const from=await screen(14,35),to=await screen(815,235);
        await page.mouse.move(from.x,from.y);await page.mouse.down();await page.mouse.move(to.x,to.y,{steps:10});await page.mouse.up();
        await page.waitForFunction(()=>Konva.stages[0].findOne('.selection-region')?.visible());
        const start=await screen(30,55);await page.mouse.move(start.x,start.y);await page.mouse.down();
        await page.evaluate(async()=>{
            phase('dragging');const s=Konva.stages[0],content=s.container().querySelector('.konvajs-content'),r=content.getBoundingClientRect(),p=s.getPointerPosition();
            for(let i=1;i<=80;i++){
                await new Promise(requestAnimationFrame);
                for(let k=0;k<4;k++)content.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,pointerType:'mouse',button:0,buttons:1,bubbles:true,cancelable:true,clientX:r.left+p.x+i*.8,clientY:r.top+p.y+i*.4}));
            }
            loadMetrics.phase='';
        });
        await page.mouse.up();await page.locator('#boardApp[data-pending="false"]').waitFor();
        const state=await api(route);assert.equal(state.changes.filter(c=>c.object?.type==='pen').length,count+8);
        assert.ok(state.changes.some(c=>c.order<=count&&c.object.y>56+Math.floor((c.order-1)/16)*28));
        const report=await page.evaluate(()=>{
            const stats=values=>{values.sort((a,b)=>a-b);return {p95:Math.round((values[Math.floor(values.length*.95)]||0)*100)/100,max:Math.round((values.at(-1)||0)*100)/100};};
            return Object.fromEntries(Object.entries(loadMetrics.reports).map(([name,m])=>[name,{fps:Math.round(m.frames.length/m.frames.reduce((a,b)=>a+b,0)*1000),frameMs:stats(m.frames),drawMs:stats(m.drawMs),draws:m.draws,reorders:m.reorders,recreated:m.recreated}]));
        });
        if(!baseline){
            let release,started;
            const blocked=new Promise(r=>{release=r;}),saving=new Promise(r=>{started=r;});
            await page.route(base+route+'/objects',async r=>{started();await blocked;await r.fallback();});
            try{
                await page.locator('[data-tool="pen"]').click();
                const p=await screen(2200,400);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+25,p.y+10,{steps:5});await page.mouse.up();await saving;
                await page.locator('[data-tool="select"]').click();
                const r=await screen(1800,170);await page.mouse.move(r.x,r.y);await page.mouse.down();await page.mouse.move(r.x+84,r.y+56,{steps:8});await page.mouse.up();
                assert.equal(await page.evaluate(id=>Konva.stages[0].findOne('#'+id).x(),rect.id),1884,'Saved objects remain movable while another stroke is still saving.');
            }finally{release();}
            await page.locator('#boardApp[data-pending="false"]').waitFor();
            const moved=(await api(route)).changes.find(c=>c.id===rect.id);assert.equal(moved.object.x,1884);assert.equal(moved.object.y,156);
            await page.reload();await page.waitForFunction(id=>Konva.stages[0]?.findOne('#'+id)?.x()===1884,rect.id);
        }
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({baseline,viewport:'2560x1440',deviceScaleFactor:2,cpuSlowdown:4,objects:count,slowSavesMs:150,livePeer:true,report,errors},null,2));
        fs.writeFileSync('/private/tmp/ds-active-load-'+(baseline?'before':'after')+'.json',JSON.stringify(report,null,2));
        if(!baseline){assert.equal(report.idle.reorders,0);assert.equal(report.writing.recreated,0);assert.ok(report.dragging.draws[1]<10,'Static ink must not redraw during every drag frame.');assert.ok(report.writing.fps>=45);assert.ok(report.dragging.fps>=45);}
    }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
