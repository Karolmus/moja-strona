// Read-only first-stroke checks on the isolated localhost preview; every stroke is cancelled.
const assert=require('node:assert/strict'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',url=process.env.WHITEBOARD_STARTUP_URL||base+'/tablica.html?board=ec8a8945dc39e5d5ead2ad7c6c784e02';
assert.equal(new URL(url).origin,base);
const board=new URL(url).searchParams.get('board');assert.ok(board);
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());assert.ok(login.token);
    const get=async()=>{const r=await fetch(base+'/api/boards/'+board,{headers:{Authorization:'Bearer '+login.token}});assert.ok(r.ok);return r.json();};
    const before=await get(),objects=before.changes.filter(c=>c.object),counts=objects.reduce((a,c)=>(a[c.object.type]=(a[c.object.type]||0)+1,a),{});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),reports=[];
    try{
        for(const baseline of process.env.WHITEBOARD_STARTUP_BASELINE==='1'?[true,false]:[false]){
            const context=await browser.newContext({viewport:{width:2560,height:1440},deviceScaleFactor:2}),errors=[];
            await context.addInitScript(token=>{localStorage.setItem('deltaSigmaAuthToken',token);window.startupLongTasks=[];new PerformanceObserver(list=>{for(const task of list.getEntries())startupLongTasks.push({start:task.startTime,duration:task.duration});}).observe({type:'longtask',buffered:true});},login.token);
            const p=await context.newPage();p.setDefaultTimeout(30000);p.on('pageerror',e=>errors.push(e.message));
            if(baseline)for(const file of ['static/whiteboard.js','static/whiteboard-model.js']){
                const body=execFileSync('git',['show','b95c12c7:'+file],{encoding:'utf8'});await p.route('**/'+file+'?*',r=>r.fulfill({body,contentType:'application/javascript'}));
            }
            const cdp=await context.newCDPSession(p);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});await cdp.send('Network.enable');await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
            const ready=()=>p.waitForFunction(id=>Konva.stages[0]&&!document.querySelector('#boardApp').hidden&&document.querySelector('#boardSelect').value===id,board);
            const stroke=async()=>p.evaluate(async()=>{
                const s=Konva.stages[0],content=s.container().querySelector('.konvajs-content'),rect=content.getBoundingClientRect(),frames=[],handlers=[],start=performance.now();let last,first,index=0;
                const send=type=>{const x=1600+index%160,y=450+Math.sin(index/7)*28,t=performance.now();content.dispatchEvent(new PointerEvent(type,{pointerId:97,pointerType:'pen',pressure:.6,button:0,buttons:type==='pointercancel'?0:1,bubbles:true,cancelable:true,clientX:rect.left+x,clientY:rect.top+y}));handlers.push(performance.now()-t);};
                send('pointerdown');
                await new Promise(resolve=>{const step=t=>{first??=t;if(last)frames.push(t-last);last=t;for(let n=0;n<4;n++){index++;send('pointermove');}if(t-first<2200)requestAnimationFrame(step);else resolve();};requestAnimationFrame(step);});
                send('pointercancel');
                const end=performance.now(),long=startupLongTasks.filter(t=>t.start>=start&&t.start<end),metric=a=>{a.sort((a,b)=>a-b);return {p95:Math.round((a[Math.floor(a.length*.95)]||0)*100)/100,max:Math.round((a.at(-1)||0)*100)/100};};
                return {startMs:Math.round(start),fps:Math.round(frames.length/frames.reduce((a,b)=>a+b,0)*1000),frames:metric(frames),handlers:metric(handlers),longTasks:long.map(t=>Math.round(t.duration)),pictures:document.querySelectorAll('#boardImages img').length};
            });
            await p.goto(url,{waitUntil:'domcontentloaded'});await ready();const first=await stroke();
            await p.waitForTimeout(5000);const warm=await stroke();
            await p.reload({waitUntil:'domcontentloaded'});await ready();const reload=await stroke();
            await context.close();assert.deepEqual(errors,[]);reports.push({baseline,counts,first,warm,reload,errors});
        }
    }finally{await browser.close();}
    assert.equal((await get()).board.revision,before.board.revision,'Cancelled strokes must not change the board.');
    console.log(JSON.stringify({viewport:'2560x1440',dpr:2,cpuSlowdown:4,reports},null,2));fs.writeFileSync('/private/tmp/ds-whiteboard-startup.json',JSON.stringify(reports,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
