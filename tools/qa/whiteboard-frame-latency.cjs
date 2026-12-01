// Simulates slower animation frames, not a microphone state. Uses disposable localhost data.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token);
    async function api(route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+login.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.ok(r.ok,await r.clone().text());return r.json();}
    const owner=(await api('/api/admin/students')).students.find(student=>student.email==='board-student-mp@example.test');assert.ok(owner);
    const board=(await api('/api/boards',{owner_id:owner.id,title:'Pomiar opóźnienia pisaka'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),reports=[];
    try{
        for(const interval of [16,33,66]){
            const context=await browser.newContext({viewport:{width:1440,height:1000}});
            await context.addInitScript(({token,email,interval})=>{
                localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');
                const nativeFrame=window.requestAnimationFrame.bind(window),nativeCancel=window.cancelAnimationFrame.bind(window),pending=new Map();let sequence=0,timer=null,frame=null;
                window.qaFrame=0;
                const pump=()=>{timer=null;frame=nativeFrame(time=>{frame=null;window.qaFrame++;const batch=[...pending.values()];pending.clear();for(const callback of batch)callback(time);if(pending.size&&timer===null)timer=setTimeout(pump,interval);});};
                window.requestAnimationFrame=callback=>{const key=++sequence;pending.set(key,callback);if(timer===null&&frame===null)timer=setTimeout(pump,interval);return key;};
                window.cancelAnimationFrame=key=>{pending.delete(key);if(!pending.size){clearTimeout(timer);timer=null;if(frame!==null){nativeCancel(frame);frame=null;}}};
            },{token:login.token,email:login.user.email,interval});
            const page=await context.newPage();page.setDefaultTimeout(20000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
            await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();
            await page.locator('[data-tool="pen"]').click();
            const report=await page.evaluate(async interval=>{
                const stage=Konva.stages[0],layer=stage.getLayers()[2],content=stage.container().querySelector('.konvajs-content'),rect=content.getBoundingClientRect();
                const samples=[],original=Konva.Path.prototype.data;let input=null,seq=0,lastPainted=-1;
                Konva.Path.prototype.data=function(...args){const result=original.apply(this,args);if(args.length&&this.getLayer()===layer&&input)this.qaInput={...input};return result;};
                layer.on('draw.qa',()=>{
                    for(const path of layer.find('Path')){
                        const sample=path.qaInput;if(!sample||sample.seq<=lastPainted)continue;lastPainted=sample.seq;
                        samples.push({ms:performance.now()-sample.time,frames:window.qaFrame-sample.frame});
                    }
                });
                const send=(type,x,y)=>{input={seq:++seq,time:performance.now(),frame:window.qaFrame};content.dispatchEvent(new PointerEvent(type,{pointerId:321,pointerType:'pen',pressure:.6,button:0,buttons:type==='pointercancel'?0:1,bubbles:true,cancelable:true,clientX:rect.left+x,clientY:rect.top+y}));};
                send('pointerdown',250,400);await new Promise(resolve=>setTimeout(resolve,interval*4+100));samples.length=0;
                for(let i=0;i<60;i++){send('pointermove',250+i*5,400+Math.sin(i/6)*30);await new Promise(resolve=>setTimeout(resolve,12));}
                await new Promise(resolve=>setTimeout(resolve,interval*4+100));send('pointercancel',550,400);
                Konva.Path.prototype.data=original;layer.off('draw.qa');
                const sorted=key=>samples.map(sample=>sample[key]).sort((a,b)=>a-b),ms=sorted('ms'),frames=sorted('frames');
                return {simulatedFrameIntervalMs:interval,paintedSamples:samples.length,latencyP50Ms:Math.round(ms[Math.floor(ms.length*.5)]),latencyP95Ms:Math.round(ms[Math.floor(ms.length*.95)]),frameDelayP50:frames[Math.floor(frames.length*.5)],frameDelayP95:frames[Math.floor(frames.length*.95)],framesObserved:window.qaFrame};
            },interval);
            assert.ok(report.paintedSamples>5,JSON.stringify(report));
            if(process.env.WHITEBOARD_LATENCY_BASELINE!=='1')assert.equal(report.frameDelayP95,1,'Input must be painted in its scheduled frame, without a second redraw frame.');
            assert.deepEqual(errors,[]);reports.push(report);await context.close();
        }
    }finally{await browser.close();}
    const report={simulationOnly:true,microphoneNotAccessed:true,reports};
    fs.writeFileSync(process.env.WHITEBOARD_LATENCY_REPORT||'/private/tmp/ds-frame-latency.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
