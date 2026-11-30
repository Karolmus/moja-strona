// Disposable localhost accounts only; no credentials are logged.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function main(){
    async function login(email,password='local-preview-password'){
        const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
        assert.equal(response.status,200);return response.json();
    }
    const admin=await login('board-preview@example.test'),teacher=await login('board-teacher@example.test'),suffix=crypto.randomBytes(4).toString('hex');
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:900}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/admin.html');await page.waitForFunction(()=>adminSessionVerified);return page;
    }
    try{
        const page=await open(admin);
        await page.evaluate(()=>{Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.qaCopiedCredentials=text;}}});});
        const name='Łucja'+suffix+' Żółć',expected='lucja'+suffix+'.z',teacherLogin='lucja'+suffix+'_zolc';
        async function createStudent(target,displayName,explicit=''){
            await target.locator('#displayName').fill(displayName);await target.locator('#studentEmail').fill(explicit);
            assert.equal(await target.locator('#studentForm').evaluate(form=>form.checkValidity()),true);
            const pending=target.waitForResponse(r=>r.url().endsWith('/api/admin/students')&&r.request().method()==='POST');
            await target.locator('#studentForm [type="submit"]').click();const response=await pending;assert.equal(response.status(),201);
            const data=await response.json();await target.locator('#credentialsBox.active').waitFor();
            assert.equal(await target.locator('#credentialsLogin').innerText(),data.student.email);
            await target.waitForFunction(()=>!document.querySelector('#displayName').value);return data;
        }
        const first=await createStudent(page,name);assert.equal(first.student.email,expected);await login(expected,first.temporary_password);
        await page.locator('#studentLoginPage').waitFor();assert.equal(await page.locator('#studentLoginPage').evaluate(link=>link.href),base+'/login.html');
        await page.locator('#copyCredentialsBtn').click();assert.equal(await page.evaluate(()=>window.qaCopiedCredentials),`Login: ${expected}\nHasło: ${first.temporary_password}\nLogowanie: ${base}/login.html`);
        const second=await createStudent(page,name);assert.equal(second.student.email,expected+'2');
        const explicit='custom-login-'+suffix;assert.equal((await createStudent(page,name,explicit)).student.email,explicit);
        await page.locator('[data-admin-tab="teachers"]').click();
        await page.locator('#teacherForm [name="display_name"]').fill(name);
        assert.equal(await page.locator('#teacherForm').evaluate(form=>form.checkValidity()),true);
        const teacherPending=page.waitForResponse(r=>r.url().endsWith('/api/admin/teachers')&&r.request().method()==='POST');
        await page.locator('#teacherForm [type="submit"]').click();const teacherResponse=await teacherPending;assert.equal(teacherResponse.status(),201);
        const tutor=await teacherResponse.json();assert.equal(tutor.teacher.email,teacherLogin);
        await page.locator('#teacherCredentials.active').waitFor();assert.equal(await page.locator('#teacherCredentialsLogin').innerText(),tutor.teacher.email);await login(tutor.teacher.email,tutor.temporary_password);
        await page.locator('#teacherLoginPage').waitFor();assert.equal(await page.locator('#teacherLoginPage').evaluate(link=>link.href),base+'/login.html');
        await page.locator('#copyTeacherCredentials').click();assert.equal(await page.evaluate(()=>window.qaCopiedCredentials),`Login: ${teacherLogin}\nHasło: ${tutor.temporary_password}\nLogowanie: ${base}/login.html`);
        await page.locator('#teacherForm [name="display_name"]').fill(name);
        const duplicatePending=page.waitForResponse(r=>r.url().endsWith('/api/admin/teachers')&&r.request().method()==='POST');
        await page.locator('#teacherForm [type="submit"]').click();const duplicate=await duplicatePending;assert.equal(duplicate.status(),201);assert.equal((await duplicate.json()).teacher.email,teacherLogin+'2');
        const teacherPage=await open(teacher),byTeacher=await createStudent(teacherPage,'Jan'+suffix+' Nauczycielski');
        assert.equal(byTeacher.student.email,'jan'+suffix+'.n');assert.deepEqual(byTeacher.student.teacher_ids,[teacher.user.id]);
        for(const width of [390,768,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
        assert.deepEqual(errors,[]);console.log(JSON.stringify({blankStudentLogin:true,blankTeacherLogin:true,polishNames:true,namesakeSuffixes:true,explicitLoginPreserved:true,generatedCredentialsVisible:true,passwordLoginWorks:true,teacherOwnershipPreserved:true,responsive:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
