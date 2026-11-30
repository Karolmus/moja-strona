// Disposable localhost accounts and boards only. Generated passwords and access links are never logged.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password='local-preview-password'){
    const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
    assert.equal(response.status,200);return response.json();
}
async function main(){
    const admin=await login('board-preview@example.test'),suffix=crypto.randomBytes(4).toString('hex');
    async function api(account,route,data,method=data?'POST':'GET',expected){
        const response=await fetch(base+route,{method,headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
        const result=await response.json();if(expected)assert.equal(response.status,expected);else assert.ok(response.ok,JSON.stringify(result));return result;
    }
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:2});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));return page;
    }
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    try{
        const page=await open(admin);await page.goto(base+'/admin.html');await page.waitForFunction(()=>adminSessionVerified);
        assert.equal(await page.locator('#studentTeacher').count(),0);
        await page.locator('[data-admin-tab="teachers"]').click();
        assert.equal(await page.locator('#teacherForm input[name="password"]').count(),0);
        const email='new-tutor-'+suffix;
        await page.locator('#teacherForm [name="display_name"]').fill('Nauczyciel konta '+suffix);await page.locator('#teacherForm [name="email"]').fill(email);
        const accountResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/teachers'&&r.request().method()==='POST');
        await page.locator('#teacherForm [type="submit"]').click();const created=await (await accountResponse).json();assert.equal(created.teacher.role,'teacher');assert.equal(created.temporary_password.length,14);
        await page.locator('#teacherCredentialsLogin').filter({hasText:email}).waitFor();assert.equal(await page.locator('#teacherCredentialsPassword').innerText(),created.temporary_password);
        const teacher=await login(email,created.temporary_password);assert.equal((await api(teacher,'/api/admin/students')).students.length,0);
        await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.qaCopiedCredentials=text;}}});});
        await page.locator('#copyTeacherCredentials').click();assert.equal(await page.evaluate(()=>window.qaCopiedCredentials),`Login: ${email}\nHasło: ${created.temporary_password}\nLogowanie: ${base}/login.html`);
        await page.locator('[data-admin-tab="students"]').click();
        async function createStudent(label,login,owner){
            await page.locator('#displayName').fill(label);await page.locator('#studentEmail').fill(login);
            const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/students'&&r.request().method()==='POST');
            await page.locator('#studentForm [type="submit"]').click();const data=await (await response).json();assert.ok(data.student);
            await page.waitForFunction(()=>document.querySelector('#displayName').value==='');
            if(owner){
                await page.locator('[data-admin-tab="teachers"]').click();
                const section=page.locator('.teacher-entry').filter({hasText:email});
                await section.locator('.teacher-add-student select').selectOption(String(data.student.id));
                const assigned=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/admin/teachers/${owner}/students`&&r.request().method()==='POST');
                await section.locator('.teacher-add-student [type="submit"]').click();data.student=(await (await assigned).json()).student;
                await page.locator('[data-admin-tab="students"]').click();
            }
            return data.student;
        }
        const own=await createStudent('Uczeń administratora '+suffix,'owner-pupil-'+suffix);assert.deepEqual(own.teacher_ids,[admin.user.id]);
        const selected=await createStudent('Uczeń wybranego nauczyciela '+suffix,'chosen-pupil-'+suffix,teacher.user.id);assert.deepEqual(selected.teacher_ids,[admin.user.id,teacher.user.id].sort((a,b)=>a-b));
        const byTeacher=(await api(teacher,'/api/admin/students',{email:'teacher-created-'+suffix,display_name:'Uczeń dodany przez nauczyciela'})).student;
        assert.deepEqual(byTeacher.teacher_ids,[teacher.user.id]);
        const first=(await api(teacher,'/api/boards',{title:'Funkcja liniowa '+suffix,owner_id:selected.id})).board;
        const second=(await api(teacher,'/api/boards',{title:'Funkcja kwadratowa '+suffix,owner_id:selected.id})).board;
        const route='/api/boards/'+first.id;
        await api(teacher,route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'pen',x:200,y:300,color:'#202631',stroke:3,points:[0,0,100,50]}});
        const uploaded=await fetch(base+route+'/images',{method:'POST',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'image/png'},body:fs.readFileSync('img/logo3.png')});assert.equal(uploaded.status,201);
        const info=(await api(teacher,route+'/info')).board;assert.ok(info.total_bytes>info.storage_bytes);
        const token=(await api(teacher,`/api/boards/students/${selected.id}/access-link`,{})).token;
        const t=await open(teacher),guest=await open(null);
        await t.goto(base+'/tablica.html?board='+first.id);await idle(t);
        const size=await t.evaluate(bytes=>DSWhiteboardModel.formatBytes(bytes),info.total_bytes);
        assert.ok((await t.locator(`#boardChoices [data-board="${first.id}"]`).textContent()).includes(size));
        await guest.goto(base+'/tablica.html#access='+token);await guest.locator('#boardLibraryList').waitFor();
        const row=guest.locator(`[data-board="${first.id}"]`);await row.waitFor();assert.equal(await row.locator('.board-library-size,.board-calendar-meta').count(),0);
        for(const width of [320,390,768,1440]){
            await guest.setViewportSize({width,height:900});assert.equal(await guest.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390)await guest.screenshot({path:path.join(out,'whiteboard-library-sizes-mobile-20261129.png'),scale:'css'});
        }
        await row.click();await idle(guest);
        t.once('dialog',dialog=>dialog.dismiss());await t.locator('#boardSelect').click();await t.locator('#pickerDeleteBoard').click();await api(teacher,route);
        await t.route(url=>new URL(url).pathname===route,async request=>{
            if(request.request().method()!=='DELETE'){await request.continue();return;}
            const response=await request.fetch();await t.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
            await t.waitForTimeout(150);await request.fulfill({response});
        });
        const deletion=t.waitForResponse(r=>new URL(r.url()).pathname===route&&r.request().method()==='DELETE');
        t.once('dialog',dialog=>dialog.accept());await t.locator('#boardSelect').click();await t.locator('#pickerDeleteBoard').click();assert.equal((await deletion).status(),200);
        await t.waitForFunction(id=>document.querySelector('#boardSelect').value===id,second.id);assert.equal(await t.locator('#accessGate').isVisible(),false);
        await guest.locator('#accessGate').filter({hasText:'Ta tablica została usunięta.'}).waitFor();
        await guest.getByRole('link',{name:'Lista tablic',exact:true}).click();await guest.locator(`[data-board="${second.id}"]`).waitFor();assert.equal(await guest.locator(`[data-board="${first.id}"]`).count(),0);
        await page.locator('[data-admin-tab="boards"]').click();const meta=page.locator('#boardStorageRows tr').filter({hasText:second.title}).locator('.board-storage-meta');await meta.waitFor();
        assert.equal(await meta.locator('span').innerText(),'0 B');
        page.once('dialog',dialog=>dialog.dismiss());await meta.getByRole('button',{name:'Usuń tablicę: '+second.title,exact:true}).click();await api(admin,'/api/boards/'+second.id);
        const removed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/boards/'+second.id&&r.request().method()==='DELETE');
        page.once('dialog',dialog=>dialog.accept());await meta.getByRole('button',{name:'Usuń tablicę: '+second.title,exact:true}).click();assert.equal((await removed).status(),200);
        await page.waitForFunction(topic=>![...document.querySelectorAll('#boardStorageRows .board-storage-open')].some(n=>n.textContent===topic),second.title);
        await api(admin,'/api/boards/'+second.id,null,'GET',404);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({teacherAccountCreated:true,randomPasswordLogin:true,copyCredentials:true,adminDefault:true,teacherSelection:true,teacherCreatedStudent:true,boardSizes:true,confirmedRemoval:true,deletionPollingRace:true,deletedBoardNotice:true,studentLinkPreserved:true,adminRemoval:true,responsive:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
