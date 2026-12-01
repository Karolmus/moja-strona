// Disposable localhost accounts and board only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Anna Nowak',email:'return-teacher-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Alicja Kowalska',email:'return-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Powrót do tablicy'})).board;
    await api(teacher,`/api/boards/${board.id}/objects`,{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'text',x:3000,y:2800,text:'Zadania z funkcji kwadratowej',fontSize:24,color:'#202631'}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1366,height:900},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;}
    const camera=page=>page.evaluate(()=>({x:Konva.stages[0].x(),y:Konva.stages[0].y(),scale:Konva.stages[0].scaleX(),tool:document.querySelector('[data-tool][aria-pressed="true"]')?.dataset.tool}));
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const t=await open(teacher),s=await open(student);await t.locator('#toggleGeometry').click();await t.locator('#zoomOut').click();await t.locator('#zoomOut').click();await frame(t);
        await t.locator('[data-tool="pen"]').click();const canvas=await t.locator('#boardCanvas').boundingBox();await t.mouse.move(600,canvas.y+340);await t.locator('#summonStudent:not([disabled])').waitFor();
        const beforeStudent=await camera(s);await t.keyboard.press('p');await s.waitForFunction(before=>Math.abs(Konva.stages[0].x()-before.x)>1||Math.abs(Konva.stages[0].y()-before.y)>1,beforeStudent);assert.equal((await camera(s)).scale,beforeStudent.scale);assert.equal((await camera(t)).tool,'pen');
        assert.equal(await t.locator('#summonStudent').getAttribute('data-shortcut'),'p');assert.equal(await t.locator('#summonStudent').getAttribute('aria-keyshortcuts'),'P');
        const saved=await camera(t),url=t.url();await t.evaluate(()=>{window.returnStage=Konva.stages[0];window.returnBoot='preserved';});
        async function unchanged(){assert.equal(t.url(),url);assert.deepEqual(await camera(t),saved);assert.equal(await t.evaluate(()=>window.returnStage===Konva.stages[0]&&window.returnBoot==='preserved'),true);}
        async function inspect(){await t.locator('#showStudentWork').click();await t.locator('#studentWorkDialog').waitFor();await t.frameLocator('#studentWorkFrame').locator('#progressDetail.active').waitFor();await t.frameLocator('#studentWorkFrame').locator('#studentLoadStatus').waitFor({state:'hidden',timeout:60000});assert.equal(await t.locator('#returnToBoard').isVisible(),true);}
        await inspect();await t.screenshot({path:path.join(out,'whiteboard-homework-return.png'),scale:'css'});await t.locator('#returnToBoard').click();await t.locator('#studentWorkDialog').waitFor({state:'hidden'});await t.waitForFunction(()=>!history.state?.studentWorkBoard);await unchanged();
        await inspect();await t.goBack();await t.locator('#studentWorkDialog').waitFor({state:'hidden'});await unchanged();
        await t.goForward();await t.locator('#studentWorkDialog').waitFor();await t.frameLocator('#studentWorkFrame').locator('#progressDetail.active').waitFor();await t.locator('#studentWorkDialog [aria-label="Zamknij podgląd"]').click();await t.locator('#studentWorkDialog').waitFor({state:'hidden'});await t.waitForFunction(()=>!history.state?.studentWorkBoard);await unchanged();
        await inspect();await t.keyboard.press('Escape');await t.locator('#studentWorkDialog').waitFor({state:'hidden'});await t.waitForFunction(()=>!history.state?.studentWorkBoard);await unchanged();
        for(const width of [390,320]){
            await t.setViewportSize({width,height:844});await frame(t);await inspect();const rects=await t.locator('.student-work-heading > *').evaluateAll(elements=>elements.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};}));
            assert.ok(rects.every(r=>r.left>=0&&r.right<=width),JSON.stringify(rects));assert.ok(rects[0].right<=rects[1].left&&rects[1].right<=rects[2].left,JSON.stringify(rects));assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390)await t.screenshot({path:path.join(out,'whiteboard-homework-return-mobile.png'),scale:'css'});
            await t.locator('#returnToBoard').click();await t.locator('#studentWorkDialog').waitFor({state:'hidden'});await t.waitForFunction(()=>!history.state?.studentWorkBoard);
        }
        assert.equal(await s.locator('#showStudentWork').isVisible(),false);assert.deepEqual(errors,[]);
        console.log(JSON.stringify({summonShortcutP:true,preservesToolAndStudentZoom:true,visibleReturnButton:true,browserBackAndForward:true,closeAndEscape:true,originalBoardInstancePreserved:true,positionZoomAndToolPreserved:true,mobile:true,studentScopeUnchanged:true,errors},null,2));
    }catch(error){
        const page=contexts[0]?.pages()[0];if(page){console.error(await page.evaluate(()=>({url:location.href,state:history.state,open:document.querySelector('#studentWorkDialog').open,frame:document.querySelector('#studentWorkFrame').contentDocument?.URL})));await page.screenshot({path:path.join(out,'whiteboard-work-return-debug.png'),scale:'css'});}throw error;
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
