// Two isolated localhost sessions, with added network latency. Never touches production data.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',baseline=process.env.WHITEBOARD_LIVE_BASELINE==='1',dense=process.env.WHITEBOARD_DENSE_PREVIEW==='1',samples=dense?560:140;
const output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const body=await r.json();assert.ok(r.ok,JSON.stringify(body));return body;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const pupil=await api(admin,'/api/admin/students',{email:'smooth-pen-'+suffix,display_name:'Uczeń testu transmisji'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(admin,'/api/boards',{owner_id:pupil.student.id,title:'Test płynności pisaka'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],traffic=[];
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function open(account){
        const context=await browser.newContext({viewport:{width:1280,height:1000},deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
        await page.route('**/live',async route=>{const body=route.request().postData()||'';traffic.push({time:Date.now(),bytes:Buffer.byteLength(body),points:(JSON.parse(body).draft?.object?.points?.length||0)/2});await delay(40);const response=await route.fetch();await delay(40);await route.fulfill({response});});
        await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();
        if(dense)await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate',{rate:4});
        return page;
    }
    async function monitor(page){await page.evaluate(()=>{
        window.penSamples=[];window.penNodes=new Set();let previous='',running=true;
        const tick=()=>{if(!running)return;const node=Konva.stages[0].find('.peer-draft').find(node=>node.find('Path').length);
            if(node){window.penNodes.add(node._id);const value=node.find('Path')[0].data();if(value!==previous){window.penSamples.push(performance.now());previous=value;}}
            requestAnimationFrame(tick);};requestAnimationFrame(tick);window.stopPenMonitor=()=>{running=false;};
    });}
    async function draw(page,other,y){
        await monitor(other);await page.locator('[data-tool="pen"]').click();
        const area=await page.locator('#boardCanvas').boundingBox();await page.mouse.move(190,area.y+y);await page.mouse.down();
        for(let i=1;i<=samples;i++){await page.mouse.move(190+i*700/samples,area.y+y+Math.sin(i/8)*38);await delay(16);}
        await delay(120);
        const result=await other.evaluate(()=>{window.stopPenMonitor();const times=window.penSamples,gaps=times.slice(1).map((time,index)=>time-times[index]).sort((a,b)=>a-b);return {updates:times.length,nodes:window.penNodes.size,medianGapMs:gaps[Math.floor(gaps.length/2)]||0,maxGapMs:gaps.at(-1)||0};});
        assert.ok(result.updates>3);assert.equal((await api(admin,'/api/boards/'+board.id)).changes.filter(change=>change.object).length,y===330?0:1);
        await page.mouse.up();await page.locator('#boardApp[data-pending="false"]').waitFor();
        await other.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length===0);
        return result;
    }
    try{
        const t=await open(admin),s=await open(student);await delay(900);
        const teacherToStudent=await draw(t,s,330),studentToTeacher=await draw(s,t,430);
        if(!baseline){for(const result of [teacherToStudent,studentToTeacher]){assert.ok(result.updates>=45,JSON.stringify(result));assert.ok(result.medianGapMs<40,JSON.stringify(result));assert.equal(result.nodes,1);}}
        const before=await s.evaluate(()=>({position:Konva.stages[0].position(),scale:Konva.stages[0].scaleX()}));
        await t.locator('[data-tool="hand"]').click();const area=await t.locator('#boardCanvas').boundingBox();await t.mouse.move(800,area.y+400);await t.mouse.down();await t.mouse.move(580,area.y+300,{steps:12});await t.mouse.up();await delay(700);
        const after=await s.evaluate(()=>({position:Konva.stages[0].position(),scale:Konva.stages[0].scaleX()}));
        if(!baseline){
            assert.deepEqual(after,before);assert.equal(await s.locator('#followTeacher').getAttribute('aria-pressed'),'false');
            await s.locator('#followTeacher').click();await s.waitForFunction(previous=>{const stage=Konva.stages[0];return stage.x()!==previous.position.x||stage.y()!==previous.position.y||stage.scaleX()!==previous.scale;},before);
            await s.reload();await s.locator('#boardApp[data-pending="false"]').waitFor();assert.equal(await s.locator('#followTeacher').getAttribute('aria-pressed'),'false');
            for(const page of [t,s])for(const width of [320,390,768,1280]){
                await page.setViewportSize({width,height:1000});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
                const back=page.locator('#boardLibraryButton');assert.equal(await back.isVisible(),true);assert.match(await back.innerText(),/Moje tablice/);
                const layout=await back.evaluate(node=>{const box=node.getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,width:box.width,height:box.height,outside:box.x<0||box.right>innerWidth};});
                assert.equal(layout.overflow,false);assert.equal(layout.outside,false);assert.ok(layout.width>=90&&layout.height>=34,JSON.stringify(layout));
                if(width===390||width===1280)await page.screenshot({path:output+`/whiteboard-smooth-${page===t?'teacher':'student'}-${width}.png`,scale:'css'});
            }
            await t.locator('#boardLibraryButton').click();await t.locator('#boardLibrary').waitFor();assert.equal(await t.locator('#boardLibraryStudentName').innerText(),'Tablice uczniów');
            await s.locator('#boardLibraryButton').click();await s.locator('#boardLibrary').waitFor();assert.equal(await s.locator('#boardLibraryStudentName').innerText(),pupil.student.display_name);
        }
        assert.equal((await api(admin,'/api/boards/'+board.id)).changes.filter(change=>change.object).length,2);assert.deepEqual(errors,[]);
        const peakPreviewPoints=Math.max(...traffic.map(entry=>entry.points));if(dense)assert.equal(peakPreviewPoints,512);
        console.log(JSON.stringify({baseline,samples,cpuSlowdown:dense?4:1,simulatedRttMs:80,teacherToStudent,studentToTeacher,peakPreviewPoints,liveRequests:traffic.length,sentBytes:traffic.reduce((sum,entry)=>sum+entry.bytes,0),autoFollowDisabled:!baseline,manualFollowStillAvailable:!baseline,backToLibraryForBothRoles:!baseline,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
