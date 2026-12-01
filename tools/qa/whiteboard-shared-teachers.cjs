// Uses disposable localhost students and teachers. No production accounts or links.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const password='local-preview-password';
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function main(){
    const admin=await login('board-preview@example.test'),first=await login('board-teacher@example.test'),suffix=crypto.randomBytes(4).toString('hex');
    async function api(account,route,data,method=data?'POST':'GET',expected){
        const response=await fetch(base+route,{method,headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
        const result=await response.json();if(expected)assert.equal(response.status,expected);else assert.ok(response.ok,JSON.stringify(result));return result;
    }
    const tutor=(await api(admin,'/api/admin/teachers',{email:'shared-tutor-'+suffix,display_name:'Drugi nauczyciel '+suffix,password})).teacher;
    const second=await login(tutor.email);
    const pupil=(await api(first,'/api/admin/students',{email:'shared-pupil-'+suffix,display_name:'Uczeń dwóch nauczycieli '+suffix,password})).student;
    assert.deepEqual(pupil.teacher_ids,[first.user.id]);
    const student=await login(pupil.email),board=(await api(first,'/api/boards',{title:'Wspólna lekcja - funkcja liniowa',owner_id:pupil.id})).board;
    const route='/api/boards/'+board.id;
    await api(second,route,null,'GET',403);
    const link=(await api(first,`/api/boards/students/${pupil.id}/access-link`,{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:2});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));return page;
    }
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    try{
        const a=await open(admin);await a.goto(base+'/admin.html');await a.locator('#student-toggle-'+pupil.id).waitFor();
        await a.locator('[data-admin-tab="teachers"]').click();
        const entry=id=>a.locator(`.teacher-entry[data-teacher-id="${id}"]`);
        await entry(second.user.id).locator('.teacher-assignment-panel > summary').click();
        const assigned=a.waitForResponse(r=>new URL(r.url()).pathname===`/api/admin/teachers/${second.user.id}/students`&&r.request().method()==='POST');
        await entry(second.user.id).locator(`input[value="${pupil.id}"]`).check();
        await entry(second.user.id).getByRole('button',{name:'Przypisz zaznaczonych (1)',exact:true}).click();
        assert.deepEqual((await (await assigned).json()).students[0].teacher_ids.sort((a,b)=>a-b),[first.user.id,second.user.id].sort((a,b)=>a-b));
        await a.waitForFunction(async id=>{const data=await window.apiFetch('/api/admin/students');return data.students.find(s=>s.id===id)?.teacher_ids.length===2;},pupil.id);
        await entry(second.user.id).locator(`.teacher-student-row[data-student-id="${pupil.id}"]`).waitFor();
        const t=await open(first),u=await open(second),adminBoard=await open(admin),s=await open(student),guest=await open(null);
        for(const page of [t,u,adminBoard,s]){await page.goto(base+'/tablica.html?board='+board.id);await idle(page);}
        await guest.goto(base+'/tablica.html?board='+board.id+'#access='+link);await idle(guest);
        const fmt=new Intl.DateTimeFormat('pl-PL',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:'Europe/Warsaw'});
        for(const page of [t,u,adminBoard]){
            assert.equal(await page.locator('#boardClock').isVisible(),false);
            assert.equal(await page.locator('#boardStopwatch').isVisible(),true);
        }
        for(const page of [s,guest]){
            assert.equal(await page.locator('#boardClock').isVisible(),true);
            assert.equal(await page.locator('#boardStopwatch').isVisible(),false);
            const value=await page.locator('#boardClock').evaluate(clock=>({text:clock.textContent,date:clock.dateTime}));assert.equal(value.text,fmt.format(new Date(value.date)));
        }
        await s.bringToFront();const old=await s.locator('#boardClock').innerText();await s.waitForFunction(text=>document.querySelector('#boardClock').textContent!==text,old,{timeout:4000});
        const both=(await api(second,'/api/boards/students')).students;assert.equal(both.filter(row=>row.id===pupil.id).length,1);
        const stroke=await api(second,route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'pen',x:200,y:300,color:'#2563eb',stroke:3,points:[0,0,100,20,150,0]}});
        await t.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id),stroke.change.id);
        for(const width of [320,390,768,1440]){
            await u.setViewportSize({width,height:900});await u.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            const layout=await u.locator('.board-header').evaluate(bar=>{const box=bar.getBoundingClientRect(),clock=document.getElementById('boardStopwatch').getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,outside:box.x<0||box.right>innerWidth+1,clockFits:clock.width>=70&&clock.x>=box.x&&clock.right<=box.right};});
            assert.deepEqual(layout,{overflow:false,outside:false,clockFits:true},JSON.stringify({width,layout}));
            if(width===390||width===1440)await u.screenshot({path:path.join(out,`whiteboard-staff-clock-${width}-20261129.png`),scale:'css'});
            await a.setViewportSize({width,height:900});assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390)await entry(second.user.id).screenshot({path:path.join(out,'admin-shared-teachers-mobile-20261129.png'),scale:'css'});
        }
        const removed=a.waitForResponse(r=>new URL(r.url()).pathname===`/api/admin/teachers/${first.user.id}/students/${pupil.id}`&&r.request().method()==='DELETE');
        a.once('dialog',dialog=>dialog.accept());
        await entry(first.user.id).locator(`[data-student-id="${pupil.id}"] [data-action="unassign"]`).click();assert.deepEqual((await (await removed).json()).student.teacher_ids,[second.user.id]);
        await api(first,route,null,'GET',403);assert.equal((await api(second,route)).changes.find(row=>row.id===stroke.change.id).object.color,'#2563eb');
        const publicBoard=await fetch(base+route,{headers:{'X-Board-Access':link}});assert.equal(publicBoard.status,200);
        await t.locator('#accessGate').waitFor({state:'visible'});assert.equal(await u.locator('#accessGate').isVisible(),false);
        await a.locator('[data-admin-tab="teachers"]').click();
        await entry(second.user.id).locator(`.teacher-student-row[data-student-id="${pupil.id}"]`).waitFor();
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({staffStopwatch:true,clockUpdates:true,studentClock:true,permanentLinkClock:true,additiveTeacherAssignment:true,bothTeachersHaveAccess:true,sharedBoardSync:true,independentRemoval:true,permanentLinkPreserved:true,responsive:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
