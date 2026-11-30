// Two independent fake accounts exercise only the isolated localhost preview.
const assert=require('node:assert/strict'),path=require('node:path'),{performance}=require('node:perf_hooks');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const login=email=>fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})}).then(r=>r.json());
async function main(){
    const teacher=await login(process.env.WHITEBOARD_TEST_TEACHER?'board-teacher@example.test':'board-preview@example.test'),student=await login('board-student-mp@example.test');
    assert.ok(teacher.token&&student.token);
    const headers={Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'};
    const board=await fetch(base+'/api/boards',{method:'POST',headers,body:JSON.stringify({title:'Test pisania na żywo',owner_id:student.user.id})}).then(r=>r.json());
    assert.ok(board.board?.id);const route=base+'/api/boards/'+board.board.id;
    const saved=()=>fetch(route,{headers}).then(r=>r.json());
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    try{
        const contexts=[],pages=[],errors=[];
        for(const [index,account] of [teacher,student].entries()){
            const context=await browser.newContext({viewport:index?{width:390,height:844}:{width:1280,height:900},deviceScaleFactor:index?3:2});contexts.push(context);
            await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),account.token);
            const page=await context.newPage();pages.push(page);page.on('pageerror',e=>errors.push(e.message));
            page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
            await page.goto(base+'/tablica.html?board='+board.board.id);
            try{await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.board.id,{timeout:5000});}
            catch(error){console.error({index,errors,body:await page.locator('body').innerText()});throw error;}
        }
        const [t,s]=pages;
        assert.equal(await t.locator('[data-tool="pen"]').getAttribute('aria-pressed'),'true');
        assert.equal(await s.locator('[data-tool="hand"]').getAttribute('aria-pressed'),'true');
        assert.equal(await s.locator('#followTeacher').getAttribute('aria-pressed'),'false');
        const start=performance.now();
        await t.mouse.move(230,460);await t.mouse.down();await t.mouse.move(330,490,{steps:35});
        await s.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length>0);
        await s.locator('.peer-board-cursor[data-drawing="true"]').waitFor();
        const previewMs=Math.round(performance.now()-start);
        assert.equal((await saved()).changes.length,0,'The pupil must see a stroke before the teacher finishes/saves it.');
        assert.equal(await t.locator('#localBoardCursor').isVisible(),true);
        const local=await t.locator('#localBoardCursor').boundingBox();assert.ok(Math.abs(local.x+2-330)<2&&Math.abs(local.y+22-490)<2);
        await s.reload();await s.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length>0);
        await s.locator('.peer-board-cursor[data-drawing="true"]').waitFor();
        await t.mouse.move(380,450,{steps:20});
        await t.screenshot({path:path.join(output,'whiteboard-live-teacher-20261128.png')});
        await s.screenshot({path:path.join(output,'whiteboard-live-student-20261128.png')});
        assert.equal(await t.locator('#localBoardCursor').isVisible(),true);
        await t.mouse.up();
        await s.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length===0);
        const first=(await saved()).changes.find(change=>!change.deleted);assert.ok(first);
        await s.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id),first.id);
        await t.locator('#boardCanvas').focus();await t.keyboard.press('Control+z');
        await t.locator('#redoBoard:not([disabled])').waitFor();await t.keyboard.press('Control+y');
        await t.locator('#undoBoard:not([disabled])').waitFor();assert.equal((await saved()).changes[0].deleted,false);
        await t.keyboard.press('Meta+z');await t.locator('#redoBoard:not([disabled])').waitFor();await t.keyboard.press('Meta+y');
        await t.locator('#undoBoard:not([disabled])').waitFor();assert.equal((await saved()).changes[0].deleted,false);
        await t.mouse.move(400,510);await t.mouse.down();await t.mouse.move(470,510,{steps:20});
        await s.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length>0);
        await t.keyboard.press('Escape');await t.mouse.up();
        await s.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length===0);
        assert.equal((await saved()).changes.filter(change=>!change.deleted).length,1,'Cancelled live ink must not remain visible or be saved.');
        const beforeFollow=await s.evaluate(()=>Konva.stages[0].position());
        await t.keyboard.press('d');await t.mouse.move(600,480);await t.mouse.down();await t.mouse.move(480,400,{steps:20});await t.mouse.up();
        await s.waitForTimeout(700);assert.deepEqual(await s.evaluate(()=>Konva.stages[0].position()),beforeFollow);
        await s.locator('#followTeacher').click();
        await s.waitForFunction(previous=>{const p=Konva.stages[0].position();return p.x!==previous.x||p.y!==previous.y;},beforeFollow);
        const area=await s.locator('#boardCanvas').boundingBox();
        await s.mouse.move(100,area.y+380);await s.mouse.down();await s.mouse.move(150,area.y+430,{steps:15});await s.mouse.up();
        assert.equal(await s.locator('#followTeacher').getAttribute('aria-pressed'),'false');
        await s.locator('#followTeacher').click();assert.equal(await s.locator('#followTeacher').getAttribute('aria-pressed'),'true');
        await t.locator('#boardCanvas').focus();await t.keyboard.press('w');
        await t.locator('#boardApp[data-pending="false"]').waitFor();
        assert.equal(await t.locator('#saveStatus').count(),0);
        for(let i=0;i<8;i++){await t.mouse.move(220+i*22,520);await t.mouse.down();await t.mouse.move(228+i*22,530,{steps:4});await t.mouse.up();}
        await t.locator('#boardApp[data-pending="false"]').waitFor();
        assert.equal((await saved()).changes.filter(change=>!change.deleted).length,9,'Every completed stroke must be saved without a visible status.');
        await t.mouse.move(1200,20);await s.waitForFunction(()=>document.querySelectorAll('.peer-board-cursor').length===0);
        assert.equal(errors.length,0,errors.join('\n'));
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.board.id,previewBeforePenUp:true,previewMs,
            pupilOpeningMidStroke:true,localCursorVisibleDuringStroke:true,remoteCursorVisibleDuringStroke:true,
            ctrlY:true,cmdY:true,cancelledDraftRemoved:true,automaticFollowDisabled:true,manualFollowView:true,manualPanStopsFollow:true,noVisibleSaveStatus:true,errors}));
        for(const context of contexts)await context.close();
    }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
