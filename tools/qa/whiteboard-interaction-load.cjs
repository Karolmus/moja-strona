// Browser measurements on an isolated local board seeded by whiteboard-load.cjs.
const assert=require('node:assert/strict'),fs=require('node:fs'),{performance}=require('node:perf_hooks');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function main(){
    const results=JSON.parse(fs.readFileSync('/private/tmp/ds-whiteboard-load.json','utf8'));
    const url=results['1000'].url;assert.ok(url.startsWith(base+'/tablica.html?board='));
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token);
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const reports=[];
    try{
        for(const mobile of [false,true]){
            const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},deviceScaleFactor:mobile?3:2});
            await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),login.token);
            const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
            const start=performance.now();await page.goto(url);
            await page.waitForFunction(()=>Konva.stages[0]?.find('Path').length===1000&&document.querySelector('#boardApp').dataset.pending==='false');
            const readyMs=Math.round(performance.now()-start);
            const cdp=await context.newCDPSession(page);await cdp.send('Performance.enable');
            const frames=await page.evaluate(()=>new Promise(resolve=>{
                const frames=[],cost=[],content=Konva.stages[0].container().querySelector('.konvajs-content');let first,last;
                function step(t){
                    first??=t;if(last)frames.push(t-last);last=t;
                    const now=performance.now();
                    content.dispatchEvent(new WheelEvent('wheel',{deltaX:0,deltaY:20,bubbles:true,cancelable:true,clientX:100,clientY:400}));
                    cost.push(performance.now()-now);
                    if(t-first<2500)requestAnimationFrame(step);
                    else{
                        const duration=t-first;frames.sort((a,b)=>a-b);cost.sort((a,b)=>a-b);
                        resolve({fps:Math.round(frames.length/duration*1000),frameP95Ms:Math.round(frames[Math.floor(frames.length*.95)]*100)/100,
                            panHandlerP95Ms:Math.round(cost[Math.floor(cost.length*.95)]*100)/100,framesOver50ms:frames.filter(t=>t>50).length});
                    }
                }requestAnimationFrame(step);
            }));
            const metrics=Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
            const pixels=await page.evaluate(()=>{
                const stage=Konva.stages[0],buffers=stage.getLayers().flatMap(layer=>[layer.getCanvas()._canvas,layer.getHitCanvas()._canvas]);
                const canvas=stage.getLayers()[1].getCanvas()._canvas,data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
                let inkPixels=0;for(let i=3;i<data.length;i+=4)if(data[i])inkPixels++;
                return {canvasBufferBytesEstimate:buffers.reduce((n,c)=>n+c.width*c.height*4,0),inkPixels};
            });
            assert.ok(pixels.inkPixels>100);assert.ok(frames.fps>20);assert.deepEqual(errors,[]);
            reports.push({viewport:mobile?'390x844':'1440x1000',deviceScaleFactor:mobile?3:2,objects:1000,readyMs,...frames,
                jsHeapBytes:Math.round(metrics.JSHeapUsedSize),...pixels,errors});
            await context.close();
        }
    }finally{await browser.close();}
    const report={localSynthetic:true,browser:'Headless Chromium on this Mac, no CPU throttling',reports};
    fs.writeFileSync('/private/tmp/ds-whiteboard-interaction-load.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
