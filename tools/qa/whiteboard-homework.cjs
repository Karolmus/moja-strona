// Disposable localhost accounts only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body,method){const r=await fetch(base+route,{method:method||(body?'POST':'GET'),headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Karol Musioł',email:'homework-teacher-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Aleksandra Kowalska',email:'homework-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Funkcja kwadratowa i nierówności - zadania z parametrem'})).board;
    await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Funkcja liniowa'});
    const token=(await api(teacher,`/api/boards/students/${pupil.student.id}/access-link`,{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],metrics=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1});contexts.push(context);if(session)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const entry=page=>page.locator(`#boardLibraryList [data-board="${board.id}"]`),notes=page=>entry(page).locator('.board-calendar-homework > span');
    const assignment='Zadania 4.1, 4.2 i 7 z lekcji 9.\nPrześlij rozwiązania na Discordzie.';
    try{
        const t=await open(teacher),s=await open(student),g=await open(null);
        await t.goto(base+'/tablica.html?board='+board.id);await idle(t);
        for(const [page,url] of [[s,base+'/tablica.html'],[g,base+'/tablica.html#access='+token]]){await page.goto(url);await page.locator('#boardLibrary').waitFor();await entry(page).waitFor();assert.equal(await notes(page).count(),0);}
        async function save(text){
            await t.locator('#showHomework').click();await t.locator('#homeworkText:enabled').waitFor();assert.equal(await t.locator('#homeworkText').evaluate(node=>node===document.activeElement),true);
            await t.locator('#homeworkText').fill(text);const response=t.waitForResponse(r=>r.url().endsWith('/homework')&&r.request().method()==='PATCH');await t.locator('#saveHomework').click();assert.equal((await response).status(),200);await t.locator('#homeworkDialog').waitFor({state:'hidden'});
        }
        await save(assignment);for(const page of [s,g])await notes(page).filter({hasText:'Zadania 4.1, 4.2 i 7'}).waitFor();
        assert.equal(await entry(s).locator('time,small').count(),0);assert.equal(await g.evaluate(()=>localStorage.getItem('deltaSigmaAuthToken')),null);
        for(const page of [s,g]){
            await entry(page).click();await idle(page);await page.locator('#showHomework').click();await page.locator('#homeworkReadout').filter({hasText:assignment}).waitFor();
            assert.equal(await page.locator('#homeworkText').isVisible(),false);assert.equal(await page.locator('#saveHomework').isVisible(),false);await page.locator('#closeHomework').click();
            await page.locator('#boardLibraryButton').click();await page.locator('#boardLibrary').waitFor();
        }
        await t.locator('#showHomework').click();await t.locator('#homeworkText:enabled').waitFor();await t.locator('#homeworkText').fill('Niezapisany szkic.');
        await api(teacher,`/api/boards/${board.id}/homework`,{homework:'Zmiana na innym urządzeniu.',expected_version:1},'PATCH');
        const conflict=t.waitForResponse(r=>r.url().endsWith('/homework')&&r.request().method()==='PATCH');await t.locator('#saveHomework').click();assert.equal((await conflict).status(),409);
        assert.equal(await t.locator('#homeworkText').inputValue(),'Niezapisany szkic.');await t.locator('#reloadHomework').click();await t.locator('#homeworkText:enabled').waitFor();assert.equal(await t.locator('#homeworkText').inputValue(),'Zmiana na innym urządzeniu.');await t.locator('#closeHomework').click();
        await save('<img src=x onerror=alert(1)>\nZadanie 5.');await notes(g).filter({hasText:'<img src=x onerror=alert(1)>'}).waitFor();assert.equal(await entry(g).locator('.board-calendar-homework img').count(),0);
        await save('');await g.waitForFunction(id=>document.querySelector(`[data-board="${id}"] .board-calendar-homework`)?.hidden,board.id);
        await save(assignment);await t.reload();await idle(t);await t.locator('#showHomework').click();await t.locator('#homeworkText:enabled').waitFor();assert.equal(await t.locator('#homeworkText').inputValue(),assignment);await t.locator('#closeHomework').click();
        for(const [page,role] of [[t,'teacher'],[s,'student']]){
            if(role==='student'){await entry(page).click();await idle(page);}
            for(const [width,height] of [[1920,1080],[1366,768],[1024,768],[768,1024],[650,900],[390,844],[320,800]]){
                await page.setViewportSize({width,height});await frame(page);
                const layout=await page.evaluate(()=>{
                    const ids=['boardLibraryButton','boardSelect','currentBoardTitle','copyStudentLink','newBoard','showHomework','showStudentWork','participants','shareBoard','exportPdf','boardStopwatch','boardClock'];
                    const nodes=ids.map(id=>({id,r:document.getElementById(id).getBoundingClientRect()})).filter(({r})=>r.width&&r.height),overlaps=[];
                    for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){const a=nodes[i],b=nodes[j];if(Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left)>1&&Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top)>1)overlaps.push([a.id,b.id]);}
                    return {width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,overlaps,header:document.querySelector('.board-header').getBoundingClientRect().height};
                });metrics.push({role,...layout});assert.equal(layout.overflow,false,JSON.stringify(layout));assert.deepEqual(layout.overlaps,[],JSON.stringify(layout));
                await page.locator('#showHomework').click();await page.locator('#homeworkDialog[aria-busy="false"]').waitFor();
                const box=await page.locator('#homeworkDialog').boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width+1&&box.y+box.height<=height+1,JSON.stringify({width,box}));await page.locator('#closeHomework').click();
            }
            await page.setViewportSize({width:1366,height:900});await frame(page);await page.locator('#boardLibraryButton').click();await page.locator('#boardLibrary').waitFor();await notes(page).filter({hasText:'Zadania 4.1'}).waitFor();
            const todayColor=await page.locator('.board-calendar-day[data-today="true"]').evaluate(node=>getComputedStyle(node).backgroundColor);assert.equal(todayColor,'rgb(240, 244, 248)');
            for(const width of [1366,768,390,320]){
                await page.setViewportSize({width,height:900});await frame(page);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
                const node=notes(page),fits=await node.evaluate(el=>el.scrollWidth<=el.clientWidth+1);assert.equal(fits,true);
                if([1366,390].includes(width))await page.screenshot({path:path.join(out,`whiteboard-homework-calendar-${role}-${width}.png`),scale:'css'});
            }
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({assignmentVisibleInCalendar:true,liveCalendarRefresh:true,studentReadOnly:true,permanentLink:true,editAndClear:true,retainedAfterReload:true,conflictingEditsProtected:true,markupSafe:true,subtleToday:true,responsive:true,metrics,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
