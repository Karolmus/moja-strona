// Disposable localhost accounts only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body,method=body?'POST':'GET'){
    const r=await fetch(base+route,{method,headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;
}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(5).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Nauczyciel nowej tablicy',email:'create-board-teacher-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupils=[];
    for(const [name,level] of [['Alicja Nowak','matura_podstawowa'],['Jan Kowalski','egzamin_osmoklasisty']]){
        const account=await api(teacher,'/api/admin/students',{display_name:name,email:'create-board-pupil-'+pupils.length+'-'+suffix,level});
        pupils.push({student:account.student,session:await login(account.student.email,account.temporary_password)});
    }
    const original=(await api(teacher,'/api/boards',{owner_id:pupils[0].student.id,title:'Istniejąca tablica'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session){
        const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});
        const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));return page;
    }
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const boards=session=>api(session,'/api/boards?owner_id='+pupils[1].student.id);
    try{
        const t=await open(teacher),posts=[];
        t.on('request',r=>{if(new URL(r.url()).pathname==='/api/boards'&&r.method()==='POST')posts.push(r.postDataJSON());});
        await t.goto(base+'/tablica.html');await t.locator(`[data-board="${original.id}"]`).waitFor();
        await t.locator('[data-today="true"] .board-calendar-create').click();await t.locator('#chooseBoardStudent').waitFor();
        assert.equal(await t.locator('#workspace').isVisible(),true);assert.equal(await t.locator('#boardLibrary').isVisible(),false);assert.equal(await t.locator('#newBoardDialog').isVisible(),false);
        assert.equal(await t.locator('[data-student][aria-selected="true"]').count(),0);assert.equal(await t.locator('[data-student]').evaluateAll(items=>items.filter(item=>item.tabIndex===0).length),1);
        assert.equal(posts.length,0);assert.equal((await boards(teacher)).boards.length,0);
        await t.reload();await t.locator('#chooseBoardStudent').waitFor();assert.equal(new URL(t.url()).searchParams.get('new'),'1');assert.equal(posts.length,0);
        for(const width of [320,390,768,1440]){
            await t.setViewportSize({width,height:1000});await frame(t);assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            assert.equal(await t.locator('#chooseBoardStudent').isVisible(),true);assert.equal(await t.locator('#studentList').isVisible(),true);
            await t.mouse.move(width/2,700);await frame(t);
            assert.equal(await t.locator('#boardCanvas').evaluate(canvas=>getComputedStyle(canvas).cursor),'default');assert.equal(await t.locator('#localBoardCursor').isVisible(),false);
            if(width===390||width===1440)await t.screenshot({path:path.join(out,`new-board-student-choice-${width}.png`),scale:'css'});
        }
        await t.locator('#boardLibraryButton').click();await t.locator('#boardLibrary').waitFor();assert.equal(new URL(t.url()).searchParams.has('new'),false);assert.equal(posts.length,0);
        await t.locator('[data-today="true"] .board-calendar-create').click();await t.locator('#chooseBoardStudent').waitFor();
        await t.locator(`[data-student="${pupils[1].student.id}"]`).dblclick();await t.waitForFunction(()=>new URL(location.href).searchParams.has('board'));await idle(t);
        assert.equal(posts.length,1);const created=(await api(teacher,'/api/boards/'+new URL(t.url()).searchParams.get('board')+'/info')).board;
        assert.equal(created.owner_id,pupils[1].student.id);assert.equal(await t.locator('#chooseBoardStudent').isVisible(),false);assert.equal(new URL(t.url()).searchParams.has('new'),false);
        await t.mouse.move(650,700);await t.locator('#localBoardCursor').waitFor();assert.equal(await t.locator('#boardCanvas').evaluate(canvas=>getComputedStyle(canvas).cursor),'none');
        assert.equal((await boards(teacher)).boards.length,1);assert.equal((await api(teacher,'/api/boards/'+original.id+'/info')).board.title,'Istniejąca tablica');
        const a=await open(admin);await a.goto(base+'/tablica.html?new=1');await a.locator('#chooseBoardStudent').waitFor();
        assert.equal(await a.locator('#boardCanvas').evaluate(canvas=>getComputedStyle(canvas).cursor),'default');
        await a.locator(`[data-student="${pupils[0].student.id}"]`).click();await a.waitForFunction(()=>new URL(location.href).searchParams.has('board'));await idle(a);
        assert.equal((await api(admin,'/api/boards/'+new URL(a.url()).searchParams.get('board')+'/info')).board.owner_id,pupils[0].student.id);
        for(const [index,{student,session}] of pupils.entries()){
            const page=await open(session),code=index?'eo':'mp',source=`zadania/kurs/${code}/test_lekcje_1_6/test_lekcje_1_6.json`;
            await page.goto(base+'/zadania.html?category=kurs');const notice=page.locator('#courseUnlockNotice');await notice.waitFor();
            await page.waitForFunction(()=>document.querySelectorAll('#sourceList button').length===6);
            assert.equal(await notice.locator('a').textContent(),'Test 1-6 (A)');
            for(const width of [390,1440]){
                await page.setViewportSize({width,height:1000});await frame(page);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
                const bounds=await notice.boundingBox(),lessons=await page.locator('#sourceList').boundingBox();assert.ok(bounds.y>=lessons.y+lessons.height-1);
                if(!index)await page.screenshot({path:path.join(out,`course-unlock-notice-${width}.png`),scale:'css'});
            }
            await notice.locator('a').click();await page.waitForURL(url=>url.searchParams.get('category')==='testy');
            await page.waitForFunction(source=>typeof selectedSource!=='undefined'&&selectedSource===source,source);
            assert.equal(await notice.isVisible(),false);
            const tasks=await api(session,'/api/course-assets/'+source.replace('zadania/kurs/',''));
            for(const task of tasks.filter(task=>['praca_domowa','zadania_powtorkowe'].includes(task.coursePart)))await api(session,'/api/progress',{
                task_id:source+':'+task.file,source_id:source,file:task.file,result:'bad',earned_points:0,max_points:task.maxPoints||1,submitted_answer:''});
            await page.goto(base+'/zadania.html?category=kurs');await page.waitForFunction(()=>document.querySelectorAll('#sourceList button').length===10);
            assert.equal(await notice.isVisible(),false);assert.equal(await page.locator('#sourceList').getByText('Lekcja 7',{exact:true}).isVisible(),true);
            await page.goto(base+'/tablica.html?new=1');await page.locator('#boardLibrary').waitFor();assert.equal(await page.locator('#chooseBoardStudent').isVisible(),false);assert.equal(await page.locator('.board-calendar-create').count(),0);
            assert.equal((await api(session,'/api/auth/me')).user.id,student.id);
        }
        await a.goto(base+'/zadania.html?category=kurs');await a.locator('#sourceList button').first().waitFor();assert.equal(await a.locator('#courseUnlockNotice').isVisible(),false);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({workspaceBeforeStudentChoice:true,nativeCursorBeforeChoice:true,penCursorAfterChoice:true,noBoardCreatedUntilChoice:true,cancelAndReloadSafe:true,doubleClickCreatesOneBoard:true,adminAndTeacherSupported:true,originalBoardUnchanged:true,mobileAndDesktop:true,studentCannotCreate:true,mpAndEoNotice:true,directTestLink:true,noticeRemovedAfterCompletion:true,staffNoticeHidden:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
