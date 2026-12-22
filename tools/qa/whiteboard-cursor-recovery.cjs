// Isolated localhost boards. Simulates pen events and failures without touching production.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=async email=>(await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})})).json();
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.ok(response.ok);return response.json();}
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Kontrola kursora i przywracania połączenia'})).board,path='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[];
    await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:teacher.token,email:teacher.user.email});
    const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
    const idle=()=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const until=async test=>{for(let i=0;i<200&&!test();i++)await page.waitForTimeout(100);assert.ok(test(),'Expected request did not arrive');};
    const failure=route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Test chwilowej niedostępności'})});
    try{
        await page.goto(base+'/tablica.html?board='+board.id);await idle();
        await page.locator('[data-tool="pen"]').click();
        await page.locator('#boardCanvas .konvajs-content').evaluate(node=>node.style.cursor='default');
        async function cursors(expected){const values=await page.locator('#boardCanvas,#boardCanvas .konvajs-content,#boardCanvas canvas').evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).cursor));assert.ok(values.length>=3);assert.ok(values.every(value=>value===expected),JSON.stringify(values));}
        await cursors('none');
        const cdp=await context.newCDPSession(page),box=await page.locator('#boardCanvas').boundingBox();
        const pen=(type,x,y,extra={})=>cdp.send('Input.dispatchMouseEvent',{type,x,y:box.y+y,pointerType:'pen',...extra});
        await pen('mouseMoved',650,380);await pen('mousePressed',650,380,{button:'left',buttons:1,force:.5});
        await pen('mouseMoved',700,400,{button:'left',buttons:1,force:.5});await pen('mouseReleased',700,400,{button:'left'});await idle();
        await page.waitForTimeout(600);await page.mouse.move(702,box.y+402);await page.locator('#localBoardCursor:not([hidden])').waitFor();
        await cursors('none');assert.match(await page.locator('#localBoardCursor img').getAttribute('src'),/pencil-cursor/);
        await page.locator('[data-tool="select"]').click();await page.locator('#boardCanvas .konvajs-content').evaluate(node=>node.style.cursor='nwse-resize');
        assert.equal(await page.locator('#boardCanvas .konvajs-content').evaluate(node=>getComputedStyle(node).cursor),'nwse-resize');
        await page.locator('[data-tool="pen"]').click();await page.mouse.move(750,box.y+420);await page.mouse.down({button:'middle'});await cursors('grabbing');
        await page.mouse.move(720,box.y+400);await page.mouse.up({button:'middle'});await cursors('none');
        await page.locator('#boardCanvas .konvajs-content').evaluate(node=>node.style.cursor='auto');await cursors('none');
        let failures=1;const reads=[];let failureAt=0;
        await page.route(base+path+'?*',async route=>{reads.push(Date.now());if(failures){failures--;failureAt=Date.now();return failure(route);}return route.continue();});
        await until(()=>reads.length>=2);
        assert.ok(reads[1]-failureAt<2000,JSON.stringify(reads));assert.doesNotMatch(await page.locator('#boardToast').innerText(),/Brak połączenia/);
        failures=2;reads.length=0;await until(()=>reads.length>=3);
        assert.ok(reads[1]-reads[0]>=450&&reads[2]-reads[1]>=900,JSON.stringify(reads));await page.unroute(base+path+'?*');
        const before=(await api(path)).changes.filter(row=>row.object).length,writes=[];let loseReply=true;
        await page.route(base+path+'/objects',async route=>{writes.push({at:Date.now(),data:route.request().postDataJSON()});if(loseReply){loseReply=false;const response=await route.fetch();assert.ok(response.ok());return failure(route);}return route.continue();});
        await page.mouse.click(800,box.y+470);await idle();assert.ok(writes.length>=2);assert.equal(writes[0].data.op_id,writes[1].data.op_id);assert.ok(writes[1].at-writes[0].at>=650);
        assert.equal((await api(path)).changes.filter(row=>row.object).length,before+1);await page.unroute(base+path+'/objects');
        let blocked=2;const queuedBefore=(await api(path)).changes.filter(row=>row.object).length,retries=[];
        await page.route(base+path+'/objects',route=>{retries.push(Date.now());return blocked-- >0?failure(route):route.continue();});
        for(let i=0;i<4;i++)await page.mouse.click(820+i*15,box.y+510);
        await idle();assert.ok(retries[1]-retries[0]>=650&&retries[2]-retries[1]>=1400,JSON.stringify(retries));assert.equal((await api(path)).changes.filter(row=>row.object).length,queuedBefore+4);await page.unroute(base+path+'/objects');
        await page.mouse.move(880,box.y+540);await page.screenshot({path:out+'/whiteboard-cursor-recovery.png',scale:'css'});
        await page.locator('#boardLibraryButton').click();assert.equal(await page.locator('#boardCanvas').getAttribute('data-custom-cursor'),'false');
        assert.deepEqual(errors,[]);console.log(JSON.stringify({penLiftKeepsOneCursor:true,inlineCursorOverride:true,resizeCursorPreserved:true,middlePan:true,transientReadRecovery:true,queuedStrokesPreserved:true,lostReplyExactlyOnce:true,calendarCursor:true,errors}));
        await cdp.detach();
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
