// Disposable localhost fixture only. No production service or database is used.
const assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',before=process.env.WHITEBOARD_BENCHMARK_BEFORE==='1',label=before?'before':'after';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(response=>response.json());assert.ok(login.token);
    const fixture='/private/tmp/ds-whiteboard-responsive-fixture.json';
    if(!fs.existsSync(fixture)){
        const api=async(route,body)=>{const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+login.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;};
        const pupil=(await api('/api/admin/students',{email:'responsiveness-'+Date.now(),display_name:'Responsywność QA',level:'matura_podstawowa'})).student;
        const board=(await api('/api/boards',{owner_id:pupil.id,title:'Pomiar płynności - 1000 obiektów'})).board;let index=0;
        const {inkObject}=await import('../../static/whiteboard-ink.mjs');
        await Promise.all(Array.from({length:4},async()=>{while(index<1000){const i=index++,samples=Array.from({length:64},(_,n)=>[n*.5,Math.sin(n/7+i)*7,.4+Math.sin(n/63*Math.PI)*.3]);
            await api('/api/boards/'+board.id+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:inkObject(samples,{x:2800+i%20*56,y:280+Math.floor(i/20)*32},'#202631',3,true)});
        }}));
        fs.writeFileSync(fixture,JSON.stringify({url:base+'/tablica.html?board='+board.id}));
    }
    const {url}=JSON.parse(fs.readFileSync(fixture,'utf8'));assert.ok(url.startsWith(base+'/tablica.html?board='));
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),reports=[];
    try{
        for(const [width,height,dpr] of [[1440,1000,2],[390,844,3]]){
            const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,hasTouch:width<600});
            await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:login.token,email:login.user.email});
            const page=await context.newPage(),errors=[];page.setDefaultTimeout(45000);page.on('pageerror',error=>errors.push(error.message));
            if(before)for(const file of ['static/whiteboard.js','static/whiteboard.css']){
                const body=execFileSync('git',['show','51d5e863:'+file],{encoding:'utf8'});await page.route('**/'+file+'?*',route=>route.fulfill({body,contentType:file.endsWith('.css')?'text/css':'application/javascript'}));
            }
            const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
            const start=performance.now();await page.goto(url);await page.waitForFunction(()=>Konva.stages[0]?.find('Path').length>=1000&&document.querySelector('#boardApp').dataset.pending==='false');
            const readyMs=Math.round(performance.now()-start);
            const report=await page.evaluate(()=>new Promise(resolve=>{
                const stage=Konva.stages[0],content=stage.container().querySelector('.konvajs-content'),rect=content.getBoundingClientRect(),frames=[],cost=[];
                const original=CanvasRenderingContext2D.prototype.clearRect;let grids=0,events=0,first,last,index=0;
                CanvasRenderingContext2D.prototype.clearRect=function(...args){if(this.canvas.id==='boardGrid')grids++;return original.apply(this,args);};
                function step(time){
                    first??=time;if(last)frames.push(time-last);last=time;
                    const start=performance.now(),delta=Math.floor(index++/20)%2?-2:2;
                    for(let i=0;i<8;i++){content.dispatchEvent(new WheelEvent('wheel',{deltaY:delta,bubbles:true,cancelable:true,clientX:rect.x+100,clientY:rect.y+Math.min(400,rect.height/2)}));events++;}
                    cost.push(performance.now()-start);
                    if(time-first<2500)requestAnimationFrame(step);else requestAnimationFrame(()=>{
                        CanvasRenderingContext2D.prototype.clearRect=original;frames.sort((a,b)=>a-b);cost.sort((a,b)=>a-b);
                        const buffers=stage.getLayers().flatMap(layer=>[layer.getCanvas()._canvas,layer.getHitCanvas()._canvas]);
                        resolve({fps:Math.round(frames.length/(time-first)*1000),frameP95Ms:Math.round(frames[Math.floor(frames.length*.95)]*100)/100,
                            panBurstP95Ms:Math.round(cost[Math.floor(cost.length*.95)]*100)/100,events,gridRedraws:grids,canvasBytes:buffers.reduce((sum,c)=>sum+c.width*c.height*4,0)});
                    });
                }
                requestAnimationFrame(step);
            }));
            assert.deepEqual(errors,[]);reports.push({viewport:`${width}x${height}`,dpr,cpuSlowdown:4,objects:1000,readyMs,...report});
            if(!before){assert.ok(report.gridRedraws<=report.events/4,'Viewport work must be frame-coalesced.');assert.ok(report.fps>=30);}
            await context.close();
        }
    }finally{await browser.close();}
    const result={label,localSynthetic:true,browser:'Chromium, 4x CPU slowdown',reports};fs.writeFileSync(`/private/tmp/ds-whiteboard-responsiveness-${label}.json`,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
