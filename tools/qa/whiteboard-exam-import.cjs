// Disposable localhost boards only; no production accounts or data.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    const api=async(route,body)=>{const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;};
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Podgląd wstawiania arkuszy'})).board,route='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),errors=[],contexts=[];
    async function open(account,viewport){
        const context=await browser.newContext({viewport,deviceScaleFactor:1,hasTouch:viewport.width<1000});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(20000);
        await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;
    }
    async function ready(page){await page.locator('#loadLesson:not([disabled])').waitFor();}
    try{
        const page=await open(teacher,{width:1920,height:1080});
        const [pen,undo,redo]=await Promise.all(['[data-tool="pen"]','#undoBoard','#redoBoard'].map(selector=>page.locator(selector).boundingBox()));
        assert.equal(pen.y,undo.y);assert.equal(undo.y,redo.y);assert.ok(undo.x-pen.x-pen.width<12);assert.ok(redo.x-undo.x-undo.width<12);
        await page.mouse.move(600,550);await page.mouse.down();await page.mouse.move(640,570,{steps:8});await page.mouse.up();
        await page.locator('#undoBoard:not([disabled])').waitFor();await page.locator('#boardApp[data-pending="false"]').waitFor();
        await page.locator('#undoBoard').click();await page.locator('#redoBoard:not([disabled])').waitFor();await page.locator('#boardApp[data-pending="false"]').waitFor();
        assert.equal((await api(route)).changes.filter(c=>c.object?.type==='pen').length,0);
        await page.locator('#redoBoard').click();await page.locator('#boardApp[data-pending="false"]').waitFor();
        assert.equal((await api(route)).changes.filter(c=>c.object?.type==='pen').length,1);
        await page.locator('#showLessons').click();await ready(page);
        let catalogRequests=0;
        await page.route('**/api/boards/exam-catalog',async route=>{catalogRequests++;await new Promise(resolve=>setTimeout(resolve,300));await route.continue();});
        await page.locator('#materialSource').selectOption('exam');await page.locator('#examLevel').selectOption('matura_rozszerzona');await ready(page);
        assert.ok((await page.locator('#examSource').inputValue()).startsWith('zadania/mr/'));assert.equal(catalogRequests,1);
        await page.unroute('**/api/boards/exam-catalog');await page.locator('#examLevel').selectOption('matura_podstawowa');await ready(page);
        const source='zadania/mp/2025/maj/2025_cke_p_m.json';
        await page.locator('#examSource').selectOption(source);await ready(page);
        await page.locator('#examFrom').selectOption('14.1_2025_cke_p_m.png');await page.locator('#examTo').selectOption('14.2_2025_cke_p_m.png');
        const response=page.waitForResponse(r=>r.url()===base+route+'/exam-tasks'&&r.request().method()==='POST');
        await page.locator('#loadLesson').click();const imported=await (await response).json();
        assert.equal(imported.count,4);assert.equal(imported.changes.filter(c=>c.object.type==='header').length,2);
        await page.locator('#lessonMessage').filter({hasText:'Wstawiono: 2'}).waitFor();
        await page.waitForFunction(()=>[...document.querySelectorAll('#boardImages img')].some(image=>image.complete&&image.naturalWidth>800));
        await page.screenshot({path:out+'/whiteboard-exam-import-desktop.png',scale:'css'});
        await page.locator('#loadLesson').click();await page.locator('#lessonMessage').filter({hasText:'Te zadania są już na tablicy.'}).waitFor();
        await page.locator('#materialSource').selectOption('review');await page.waitForFunction(()=>!document.querySelector('#studentTaskList').hidden&&document.querySelector('#lessonFields').hidden);
        await page.locator('#materialSource').selectOption('lesson');await ready(page);assert.ok(await page.locator('#lessonFrom option').count());
        await page.locator('#materialSource').selectOption('exam');await ready(page);
        await page.locator('#examSource').selectOption('zadania/mp/2026/czerwiec/2026_cke_p_c.json');await ready(page);
        const taskCount=await page.locator('#examFrom option').count();
        const fullResponse=page.waitForResponse(r=>r.url()===base+route+'/exam-tasks'&&r.request().method()==='POST');
        await page.locator('#loadLesson').click();const full=await (await fullResponse).json();
        assert.equal(full.changes.filter(c=>c.object.type==='header').length,taskCount);
        await page.locator('#lessonMessage').filter({hasText:'Wstawiono: '+taskCount}).waitFor();
        await page.locator('#examLevel').selectOption('matura_rozszerzona');await ready(page);
        assert.ok((await page.locator('#examSource').inputValue()).startsWith('zadania/mr/'));
        await page.locator('#examTo').selectOption(await page.locator('#examFrom').inputValue());
        const mrResponse=page.waitForResponse(r=>r.url()===base+route+'/exam-tasks'&&r.request().method()==='POST');
        await page.locator('#loadLesson').click();const mr=await (await mrResponse).json();assert.equal(mr.changes.filter(c=>c.object.type==='header').length,1);
        const pupil=await open(student,{width:390,height:844});
        assert.equal(await pupil.locator('#showLessons').isVisible(),false);
        await pupil.locator('#fitBoard:not([disabled])').click();
        await pupil.waitForFunction(()=>[...document.querySelectorAll('#boardImages img')].some(image=>image.complete&&image.naturalWidth>800));
        assert.equal(await pupil.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await pupil.locator('#moreToolsToggle').click();
        const controls=await pupil.locator('.history-tools button').evaluateAll(buttons=>buttons.map(button=>{const box=button.getBoundingClientRect();return{x:box.x,y:box.y,width:box.width,height:box.height};}));
        assert.equal(controls.length,2);assert.ok(controls.every(box=>box.width>=44&&box.height>=44));
        assert.ok(controls[1].x-controls[0].x-controls[0].width>=8);
        await pupil.screenshot({path:out+'/whiteboard-exam-import-mobile.png',scale:'css'});
        for(const [width,height] of [[320,844],[360,844],[430,844],[650,900],[844,390]]){
            await pupil.setViewportSize({width,height});
            await pupil.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            if(await pupil.locator('#moreToolsToggle').getAttribute('aria-expanded')!=='true')await pupil.locator('#moreToolsToggle').click();
            await pupil.locator('#undoBoard').scrollIntoViewIfNeeded();
            const boxes=await pupil.locator('.history-tools button').evaluateAll(buttons=>buttons.map(button=>{const b=button.getBoundingClientRect();return{x:b.x,y:b.y,width:b.width,height:b.height};}));
            assert.ok(boxes.every(b=>b.width>=44&&b.height>=44),JSON.stringify({width,boxes}));
            assert.ok(boxes[1].x-boxes[0].x-boxes[0].width>=8,JSON.stringify({width,boxes}));
            const overflow=await pupil.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,items:[...document.querySelectorAll('body *')].filter(node=>node.getClientRects().length&&node.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(node=>({id:node.id,className:String(node.className),right:node.getBoundingClientRect().right}))}));
            assert.ok(overflow.scrollWidth<=width,JSON.stringify(overflow));
        }
        await pupil.locator('#moreToolsToggle').click();await pupil.close();
        for(const [width,height] of [[1280,800],[1440,900],[1920,1080]]){
            await page.setViewportSize({width,height});
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            const boxes=await Promise.all(['[data-tool="pen"]','#undoBoard','#redoBoard'].map(selector=>page.locator(selector).boundingBox()));
            assert.ok(boxes.every(Boolean),String(width));assert.equal(boxes[0].y,boxes[1].y);assert.equal(boxes[1].y,boxes[2].y);
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        }
        await page.setViewportSize({width:390,height:844});
        await page.locator('#closeLessons').click();await page.locator('#moreToolsToggle').click();
        await page.locator('#showLessons').scrollIntoViewIfNeeded();await page.locator('#showLessons').click();await ready(page);
        const panel=await page.locator('#lessonPanel').boundingBox();assert.ok(panel.x>=0&&panel.x+panel.width<=390&&panel.height>100);
        await page.screenshot({path:out+'/whiteboard-exam-picker-mobile.png',scale:'css'});
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,undoRedoAdjacent:true,historyActions:true,sharedContextRepeated:true,duplicateSafe:true,fullExamTasks:taskCount,extendedExam:true,sourceSwitching:true,studentSeesImages:true,mobileTouchTargets:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
