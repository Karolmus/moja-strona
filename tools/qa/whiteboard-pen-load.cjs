// Only uses the isolated local preview. Cancelled strokes never alter saved boards.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function main(){
    const url=JSON.parse(fs.readFileSync('/private/tmp/ds-whiteboard-load.json','utf8'))['1000'].url;
    assert.ok(url.startsWith(base+'/tablica.html?board='));
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token);
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const reports=[];
    try{
        for(const mobile of [false,true]){
            const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},deviceScaleFactor:mobile?3:2});
            await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),login.token);
            const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
            await page.goto(url);
            await page.waitForFunction(()=>Konva.stages[0]?.find('Path').length===1000&&document.querySelector('#boardApp').dataset.pending==='false');
            const cdp=await context.newCDPSession(page);
            // The same synthetic 4x slowdown on both revisions approximates a slower device.
            await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
            const samples=await page.evaluate(async()=>{
                const stage=Konva.stages[0],content=stage.container().querySelector('.konvajs-content'),rect=content.getBoundingClientRect();
                const frames=[],draws=[],paths=[],events=[],originalDraw=Konva.Layer.prototype.draw,originalData=Konva.Path.prototype._readDataAttribute;
                Konva.Layer.prototype.draw=function(...args){const start=performance.now(),result=originalDraw.apply(this,args);draws.push(performance.now()-start);return result;};
                Konva.Path.prototype._readDataAttribute=function(...args){const start=performance.now(),result=originalData.apply(this,args);paths.push(performance.now()-start);return result;};
                const send=(type,x,y)=>{
                    const start=performance.now();
                    content.dispatchEvent(new PointerEvent(type,{pointerId:31,pointerType:'pen',pressure:.6,button:0,buttons:type==='pointercancel'?0:1,
                        bubbles:true,cancelable:true,clientX:rect.left+x,clientY:rect.top+y}));
                    events.push(performance.now()-start);
                };
                let last;
                send('pointerdown',80,300);
                await new Promise(resolve=>{
                    let first,index=0;
                    const step=t=>{
                        first??=t;if(last)frames.push(t-last);last=t;
                        // Four pen samples per frame, including pressure, with a long continuous stroke.
                        for(let p=0;p<4;p++,index++)send('pointermove',80+(index%180)*1.1,300+Math.sin(index/8)*38+Math.floor(index/180)*4);
                        if(t-first<3000)requestAnimationFrame(step);else resolve();
                    };requestAnimationFrame(step);
                });
                send('pointercancel',120,300);
                Konva.Layer.prototype.draw=originalDraw;Konva.Path.prototype._readDataAttribute=originalData;
                const metric=values=>{values.sort((a,b)=>a-b);return {p50:Math.round(values[Math.floor(values.length*.5)]*100)/100,p95:Math.round(values[Math.floor(values.length*.95)]*100)/100,max:Math.round(values.at(-1)*100)/100};};
                return {fps:Math.round(frames.length/frames.reduce((n,v)=>n+v,0)*1000),frameMs:metric(frames),drawMs:metric(draws),pathUpdateMs:metric(paths),pointerHandlerMs:metric(events),framesOver50ms:frames.filter(t=>t>50).length,
                    canvasBufferBytesEstimate:stage.getLayers().flatMap(layer=>[layer.getCanvas()._canvas,layer.getHitCanvas()._canvas]).reduce((n,c)=>n+c.width*c.height*4,0)};
            });
            await cdp.send('Emulation.setCPUThrottlingRate',{rate:1});
            assert.ok(samples.fps>=45,`Pen drawing must remain responsive under load: ${samples.fps} fps`);
            assert.ok(samples.frameMs.p95<=34,`Pen frame p95 is too slow: ${samples.frameMs.p95} ms`);
            assert.deepEqual(errors,[]);
            reports.push({viewport:mobile?'390x844':'1440x1000',objects:1000,cpuSlowdown:4,...samples,errors});
            await context.close();
        }
    }finally{await browser.close();}
    const report={localSynthetic:true,reports};
    fs.writeFileSync(process.env.WHITEBOARD_PEN_REPORT||'/private/tmp/ds-whiteboard-pen-load.json',JSON.stringify(report,null,2));
    console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
