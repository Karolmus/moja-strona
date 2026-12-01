// Isolated localhost accounts and SQLite fixtures only. No production data or credentials.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,route,data,method=data?'POST':'GET'){
        const r=await fetch(base+route,{method,headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const body=await r.json();assert.ok(r.ok,JSON.stringify(body));return body;
    }
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutors=[];
    for(let i=0;i<2;i++){const result=await api(admin,'/api/admin/teachers',{email:'calendar-teacher-'+i+'-'+suffix,display_name:i?'Drugi nauczyciel':'Karol Musioł'});tutors.push(await login(result.teacher.email,result.temporary_password));}
    const teacher=tutors[0],pupils=[];
    for(const name of ['Aleksandra Kowalska','Jan Nowak','Maja Wiśniewska'])pupils.push(await api(teacher,'/api/admin/students',{email:'calendar-student-'+pupils.length+'-'+suffix,display_name:name}));
    const foreign=await api(tutors[1],'/api/admin/students',{email:'calendar-student-foreign-'+suffix,display_name:'Uczeń innego nauczyciela'}),boards=[];
    async function board(account,owner,title,stamp){
        const value=(await api(account,'/api/boards',{owner_id:owner,title})).board;
        await api(account,`/api/boards/${value.id}/objects`,{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'text',x:3200,y:280,width:600,height:55,fontSize:30,text:title,color:'#202631'}});
        const seeded=spawnSync('/private/tmp/ds-whiteboard-20261129/bin/python',['tools/qa/whiteboard-calendar-dates.py'],{input:JSON.stringify([{id:value.id,created_at:stamp}]),encoding:'utf8'});
        assert.equal(seeded.status,0,seeded.stderr);return value;
    }
    for(const [topic,stamp] of [
        ['Potęgi i pierwiastki','2026-10-27T15:00:00+00:00'],['Funkcja liniowa','2026-11-02T15:00:00+00:00'],
        ['Miejsca zerowe i postać kanoniczna funkcji kwadratowej','2026-11-05T16:00:00+00:00'],
        ['Nierówności kwadratowe','2026-11-12T15:00:00+00:00'],['Optymalizacja','2026-11-19T15:00:00+00:00'],
        ['Ciąg arytmetyczny','2026-11-26T15:00:00+00:00'],['Powtórka przed sprawdzianem','2026-11-26T16:00:00+00:00'],
        ['Wzory i zadania z ciągów','2026-11-30T09:00:00+00:00']
    ])boards.push(await board(teacher,pupils[0].student.id,topic,stamp));
    for(let i=0;i<6;i++)boards.push(await board(teacher,pupils[0].student.id,'Zadania powtórkowe '+(i+1),`2026-11-26T${String(8+i).padStart(2,'0')}:00:00+00:00`));
    const jan=await board(teacher,pupils[1].student.id,'Geometria','2026-11-30T11:00:00+00:00');
    const hidden=await board(tutors[1],foreign.student.id,'Tablica innego korepetytora','2026-11-30T13:00:00+00:00');
    const student=await login(pupils[0].student.email,pupils[0].temporary_password),token=(await api(teacher,`/api/boards/students/${pupils[0].student.id}/access-link`,{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],calendarRequests=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:1080},deviceScaleFactor:2});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
        if(account===teacher)page.on('request',request=>{const url=new URL(request.url());if(url.pathname==='/api/boards/calendar')calendarRequests.push(url.searchParams);});
        return page;
    }
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html');await t.locator(`#boardLibraryList [data-board="${jan.id}"]`).waitFor();
        const s=await open(student);await s.goto(base+'/tablica.html');await s.locator('#boardCalendarTitle').filter({hasText:'Listopad 2026'}).waitFor();
        const g=await open(null);await g.goto(base+'/tablica.html#access='+token);await g.locator('#boardCalendarTitle').filter({hasText:'Listopad 2026'}).waitFor();
        assert.equal(await t.locator('#boardLibraryStudentName').innerText(),'Tablice uczniów');
        assert.equal(await t.locator('#studentList').isVisible(),false);assert.equal(await t.locator('#copyStudentLink').isVisible(),false);
        assert.equal(await t.locator('#boardLibraryList a').count(),boards.length+1);assert.equal(await t.locator(`[data-board="${hidden.id}"]`).count(),0);
        for(const page of [s,g]){
            assert.equal(await page.locator('#workspace').isVisible(),false);assert.equal(await page.locator('#boardLibraryList a').count(),boards.length-1);
            assert.equal(await page.locator('#boardLibraryStudentName').innerText(),'Aleksandra Kowalska');assert.equal(await page.locator(`[data-board="${jan.id}"]`).count(),0);
            assert.equal(await page.locator('#boardLibraryList .board-calendar-meta,#boardLibraryList .board-calendar-student').count(),0);
        }
        assert.equal(await t.locator(`[data-board="${jan.id}"] .board-calendar-student`).innerText(),'Jan Nowak');
        const oldWeek=t.locator('[data-week="2026-11-23"]'),currentWeek=t.locator('[data-week="2026-11-30"]');
        assert.equal(await t.locator('#boardLibraryList > section').first().getAttribute('data-week'),'2026-11-30');
        assert.equal(await oldWeek.getAttribute('data-expanded'),'false');assert.equal(await currentWeek.getAttribute('data-expanded'),'true');
        await oldWeek.locator('.board-calendar-week-toggle').click();assert.equal(await oldWeek.locator('[data-date="2026-11-26"] a:visible').count(),8);
        await t.waitForTimeout(1600);assert.equal(await oldWeek.getAttribute('data-expanded'),'true');
        await oldWeek.locator('.board-calendar-week-toggle').press('Enter');await oldWeek.locator('[data-date="2026-11-26"] .board-calendar-day-count').click();
        assert.equal(await oldWeek.locator('[data-date="2026-11-26"] a').first().evaluate(node=>node===document.activeElement),true);await oldWeek.locator('.board-calendar-week-toggle').click();
        for(const width of [320,390,768,1440])for(const [role,page] of [['teacher',t],['student',s]]){
            await page.setViewportSize({width,height:1080});await frame(page);
            const layout=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,bad:[...document.querySelectorAll('.board-calendar-entry strong,.board-calendar-student')].filter(node=>!node.closest('[data-expanded="false"]')).some(node=>node.scrollWidth>node.clientWidth+1)}));
            assert.equal(layout.overflow,false,JSON.stringify({width,role,layout}));assert.equal(layout.bad,false);
            if(role==='teacher'){const mini=await oldWeek.locator('.board-calendar-week-days').boundingBox();assert.ok(mini.height<100);assert.equal(await currentWeek.getAttribute('data-expanded'),'true');}
            if(width===390||width===1440)await page.screenshot({path:out+`/kalendarz-tablic-${role}-${width}-20261130.png`,scale:'css'});
        }
        await t.locator('#boardCalendarPrevious').click();await t.locator(`#boardLibraryList [data-board="${boards[0].id}"]`).waitFor();
        await t.waitForFunction(()=>document.querySelectorAll('#boardLibraryList a').length===1);assert.equal(await t.locator('#boardCalendarTitle').innerText(),'Październik 2026');
        await t.locator('#boardCalendarNext').click();await t.locator(`#boardLibraryList [data-board="${jan.id}"]`).waitFor();
        const nextMonth=await board(teacher,pupils[0].student.id,'Kolejne spotkanie','2026-12-02T14:00:00+00:00');
        await t.locator(`#boardLibraryList [data-board="${nextMonth.id}"]`).waitFor();assert.equal(await t.locator('#boardCalendarTitle').innerText(),'Listopad 2026');assert.equal(await s.locator(`[data-board="${nextMonth.id}"]`).count(),0);
        await t.locator(`#boardLibraryList [data-board="${jan.id}"]`).click();await t.locator('#workspace').waitFor();await idle(t);
        assert.equal(await t.locator(`[data-student="${pupils[1].student.id}"]`).getAttribute('aria-selected'),'true');assert.equal(await t.locator('#boardSelect').evaluate(node=>node.value),jan.id);
        await t.goto(base+'/tablica.html');await t.locator(`#boardLibraryList [data-board="${jan.id}"]`).waitFor();
        await t.locator('[data-today="true"] .board-calendar-create').click();await t.locator('#chooseBoardStudent').waitFor();
        assert.equal(await t.locator('#newBoardDialog').isVisible(),false);await t.locator(`[data-student="${pupils[2].student.id}"]`).click();await t.waitForFunction(()=>new URL(location.href).searchParams.has('board'));await idle(t);
        const createdBoard=(await api(teacher,'/api/boards/'+new URL(t.url()).searchParams.get('board')+'/info')).board;assert.equal(createdBoard.owner_id,pupils[2].student.id);
        assert.equal(await t.locator('#studentList').isVisible(),true);assert.equal(await t.locator('#boardSelect').isVisible(),true);
        const href=t.url();await t.reload();await t.locator('#workspace').waitFor();assert.equal(t.url(),href);
        await g.locator(`#boardLibraryList [data-board="${boards[1].id}"]`).click();await g.locator('#workspace').waitFor();assert.ok(g.url().endsWith('#access='+token));
        await g.locator('#boardLibraryButton').click();await g.locator('#boardLibrary').waitFor();
        assert.ok(calendarRequests.length>0&&calendarRequests.every(params=>params.get('month')&&!params.has('owner_id')));assert.deepEqual(errors,[]);
        console.log(JSON.stringify({allPupilsInOneCalendar:true,studentNames:true,otherTeacherHidden:true,studentIsolation:true,monthlyQueries:true,compactArchivedWeeks:true,fullCurrentWeek:true,eightBoardsPerDay:true,expansionSurvivesRefresh:true,crossMonthWeek:true,openingBoardSelectsOwner:true,newBoardOwnerSelector:true,permanentStudentLink:true,inBoardNavigationUnchanged:true,responsive:true,screenshots:4,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
