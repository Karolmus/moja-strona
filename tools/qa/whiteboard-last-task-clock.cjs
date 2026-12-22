// Disposable localhost boards only; no production data is used.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const previous=(await api('/api/boards',{owner_id:student.user.id,title:'Poprzednie zajęcia: kursy'})).board;
    const tasks=(await api('/api/boards/lessons/tasks?course=mp&lesson=9&section=praca_domowa')).tasks;
    await api('/api/boards/'+previous.id+'/lessons',{course:'mp',lesson:9,section:'praca_domowa',from_file:tasks[0].file,to_file:tasks[1].file});
    const eo=(await api('/api/boards/lessons/tasks?course=eo&lesson=1&section=zadania')).tasks;
    await api('/api/boards/'+previous.id+'/lessons',{course:'eo',lesson:1,section:'zadania',from_file:eo[0].file,to_file:eo[0].file});
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Podgląd: ostatnie zadanie'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:960}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;
    }
    async function minute(page,value,highlight){
        await page.clock.setFixedTime(new Date('2026-12-20T13:'+value+':10Z'));
        await page.waitForFunction(highlight=>document.querySelector('#teacherClock').dataset.hourEnd===String(highlight),highlight);
    }
    try{
        const t=await open(teacher);await t.locator('#showLessons').click();await t.waitForFunction(()=>document.querySelector('#lessonCourse').value==='eo');
        await t.locator('#lessonCourse').selectOption('mp');await t.locator('#lastLessonTaskTitle').filter({hasText:'MP · Lekcja 9'}).waitFor();
        assert.equal(await t.locator('#lastLessonTaskTitle').innerText(),'MP · Lekcja 9 - zadanie domowe '+tasks[1].label);
        assert.match(await t.locator('#lastLessonTaskBoard').innerText(),/Funkcja kwadratowa/);
        const initial=await t.locator('#lessonFrom').inputValue();assert.notEqual(initial,tasks[1].file);
        await t.locator('#lessonCourse').selectOption('eo');await t.locator('#lastLessonTaskTitle').filter({hasText:'EO · Lekcja 1 - zadanie 1'}).waitFor();
        await t.locator('#lessonCourse').selectOption('mp');await t.locator('#lastLessonTaskTitle').filter({hasText:'MP · Lekcja 9'}).waitFor();
        await t.locator('#lessonNumber').selectOption('9');await t.locator('#lessonSection').selectOption('praca_domowa');await t.locator('#loadLesson:not([disabled])').waitFor();
        await t.locator('#lessonFrom').selectOption(tasks[2].file);await t.locator('#lessonTo').selectOption(tasks[2].file);
        const imported=t.waitForResponse(response=>response.url()===base+'/api/boards/'+board.id+'/lessons'&&response.request().method()==='POST');
        await t.locator('#loadLesson').click();assert.ok((await (await imported).json()).count);
        await t.locator('#lastLessonTaskTitle').filter({hasText:'zadanie domowe '+tasks[2].label}).waitFor();
        const ordinary=await t.locator('#boardStopwatch').boundingBox();
        await minute(t,'54',false);await minute(t,'55',true);await t.waitForFunction(()=>getComputedStyle(document.querySelector('#teacherClock')).color==='rgb(255, 255, 255)');
        assert.deepEqual(await t.locator('#boardStopwatch').boundingBox(),ordinary);
        await t.screenshot({path:out+'/whiteboard-last-task-clock-desktop.png',scale:'css'});
        await t.locator('#toggleTheme').click();await t.waitForFunction(()=>getComputedStyle(document.querySelector('#teacherClock')).color==='rgb(255, 255, 255)');await t.locator('#toggleTheme').click();
        await t.setViewportSize({width:390,height:844});assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await t.screenshot({path:out+'/whiteboard-last-task-clock-mobile.png',scale:'css'});await minute(t,'56',true);await minute(t,'59',true);await minute(t,'00',false);
        const s=await open(student);await minute(s,'55',false);await s.waitForFunction(()=>document.querySelector('#boardClock').textContent.includes(':55:'));
        assert.equal(await s.locator('#boardStopwatch').isVisible(),false);assert.equal(await s.locator('#showLessons').isVisible(),false);
        await t.bringToFront();await t.reload();await t.locator('#boardApp[data-pending="false"]').waitFor();
        await t.locator('#moreToolsToggle').click();await t.locator('#showLessons').click();await t.locator('#lastLessonTaskTitle').filter({hasText:'zadanie domowe '+tasks[2].label}).waitFor();
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({previousBoardHint:true,separateCourses:true,rangeNotChanged:true,refreshAfterImport:true,persistentAfterReload:true,teacherMinutes55Through59:true,studentUnchanged:true,darkTheme:true,desktopMobile:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
