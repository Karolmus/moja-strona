// Uses disposable localhost accounts, images and PDFs only. Credentials are never logged.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',fixtures='/private/tmp/ds-board-import-qa';
async function main(){
    async function login(email,password='local-preview-password'){
        const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200);return response.json();
    }
    const admin=await login('board-preview@example.test'),suffix=crypto.randomBytes(4).toString('hex');
    async function api(account,route,data){
        const response=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
        const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;
    }
    const tutor=await api(admin,'/api/admin/teachers',{email:'import-tutor-'+suffix,display_name:'Nauczyciel PDF '+suffix});
    const teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const unassigned=await api(admin,'/api/admin/students',{email:'import-free-'+suffix,display_name:'Uczeń wolny '+suffix,teacher_ids:[]});
    const shared=await api(admin,'/api/admin/students',{email:'import-shared-'+suffix,display_name:'Uczeń wspólny '+suffix});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));return page;
    }
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor({timeout:60000});
    try{
        const a=await open(admin);await a.goto(base+'/admin.html');await a.waitForFunction(()=>adminSessionVerified);await a.locator('[data-admin-tab="teachers"]').click();
        const section=a.locator('.teacher-entry').filter({hasText:tutor.teacher.email});await section.locator('form.teacher-add-student').waitFor();
        await section.locator('form.teacher-add-student select').selectOption(String(shared.student.id));
        const assign=a.waitForResponse(r=>r.url().endsWith(`/api/admin/teachers/${teacher.user.id}/students`)&&r.request().method()==='POST');
        await section.locator('form.teacher-add-student button[type="submit"]').click();const assigned=await (await assign).json();
        assert.deepEqual(assigned.student.teacher_ids,sorted([admin.user.id,teacher.user.id]));
        const t=await open(teacher);await t.goto(base+'/admin.html');await t.waitForFunction(()=>adminSessionVerified);
        await t.locator('#teacherAssignPanel summary').click();await t.locator('#unassignedStudent option[value="'+unassigned.student.id+'"]').waitFor({state:'attached'});
        assert.equal(await t.locator('#unassignedStudent option[value="'+shared.student.id+'"]').count(),0);
        await t.locator('#unassignedStudent').selectOption(String(unassigned.student.id));
        const claim=t.waitForResponse(r=>r.url().endsWith(`/api/teacher/students/${unassigned.student.id}/assign`)&&r.request().method()==='POST');
        await t.locator('#claimStudentButton').click();assert.equal((await claim).status(),200);
        await t.locator('#studentTable .student-toggle').filter({hasText:unassigned.student.display_name}).waitFor();
        const board=(await api(teacher,'/api/boards',{owner_id:unassigned.student.id,title:'Import PDF i obrazu'})).board,route='/api/boards/'+board.id;
        await t.goto(base+'/tablica.html?board='+board.id);await idle(t);
        const upload=t.waitForResponse(r=>r.url().endsWith(route+'/images')&&r.request().method()==='POST');
        await t.locator('#imageFile').setInputFiles(fixtures+'/large-image.png');assert.equal((await upload).status(),201);await idle(t);
        const before=(await api(teacher,route+'/info')).board.image_bytes,original=fs.statSync(fixtures+'/large-image.png').size;
        assert.ok(before<original*.8&&before<=4*1024*1024);
        await t.locator('#imageFile').setInputFiles(fixtures+'/pages.pdf');await t.locator('#importPdfCount').filter({hasText:'4'}).waitFor();
        await t.locator('#importPdfPages').fill('0');await t.locator('#insertPdfPages').click();await t.locator('#importPdfMessage').filter({hasText:'Nieprawidłowy'}).waitFor();
        await t.locator('#importPdfPages').fill('1, 3');await t.locator('#insertPdfPages').click();await t.locator('#importPdfDialog').waitFor({state:'hidden',timeout:60000});await idle(t);
        const images=(await api(teacher,route)).changes.filter(c=>c.object?.type==='image').sort((a,b)=>a.order-b.order);assert.equal(images.length,3);
        const pages=images.slice(1);assert.equal(pages[0].object.x,pages[1].object.x);assert.ok(Math.abs(pages[1].object.y-pages[0].object.y-pages[0].object.height-84)<.1);
        for(let i=0;i<pages.length;i++){
            const response=await fetch(base+route+'/images/'+pages[i].object.imageId,{headers:{Authorization:'Bearer '+teacher.token}});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/image\/webp/);
            fs.writeFileSync(fixtures+`/imported-page-${i+1}.webp`,Buffer.from(await response.arrayBuffer()));
        }
        await t.screenshot({path:'/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf/imported-pdf-20261129.png',scale:'css'});
        await t.locator('#imageFile').setInputFiles(fixtures+'/pages.pdf');await t.locator('#importPdfPages:not([disabled])').waitFor();await t.keyboard.press('Escape');await idle(t);
        assert.equal((await api(teacher,route)).changes.filter(c=>c.object?.type==='image').length,3);
        await t.locator('#imageFile').setInputFiles({name:'broken.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a PDF')});
        await t.locator('#importPdfMessage').filter({hasText:'Nie udało się'}).waitFor();await t.locator('#cancelPdfImport').click();await idle(t);
        if(await t.locator('#geometryToolbar').isVisible())await t.locator('#toggleGeometry').click();
        for(const tool of ['erase','eraser']){
            await t.locator(`[data-tool="${tool}"]`).click();await t.mouse.move(720,650);await t.waitForTimeout(100);
            assert.equal(await t.locator('#localBoardCursor').isVisible(),true);assert.match(await t.locator('#localBoardCursor img').getAttribute('src'),/eraser\.svg$/);
            assert.equal(await t.locator('#boardCanvas').evaluate(n=>n.style.cursor),'none');
        }
        await t.setViewportSize({width:390,height:900});
        await t.locator('#imageFile').setInputFiles(fixtures+'/pages.pdf');await t.locator('#importPdfPages:not([disabled])').waitFor();
        assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await t.locator('#cancelPdfImport').click();await idle(t);
        const pupil=await login(unassigned.student.email,unassigned.temporary_password),s=await open(pupil);await s.goto(base+'/tablica.html?board='+board.id);await idle(s);
        assert.equal((await api(pupil,route)).changes.filter(c=>c.object?.type==='image').length,3);
        await t.setViewportSize({width:1440,height:1000});
        await t.route(url=>url.pathname==='/api/boards'&&url.searchParams.get('owner_id')===String(shared.student.id),async request=>{await t.waitForTimeout(400);await request.continue();});
        await t.locator(`[data-student="${shared.student.id}"]`).click();assert.equal(await t.locator(`[data-student="${shared.student.id}"]`).isDisabled(),true);assert.equal(await t.locator('#boardSelect').isDisabled(),true);assert.equal(await t.locator('#workspace').evaluate(n=>n.inert),true);
        await t.locator('#studentList[aria-busy="false"]').waitFor();assert.equal(await t.locator('#boardSelect').evaluate(n=>n.value),'');
        await t.locator(`[data-student="${unassigned.student.id}"]`).click();await t.locator('#studentList[aria-busy="false"]').waitFor();await idle(t);assert.equal(await t.locator('#boardSelect').evaluate(n=>n.value),board.id);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({teacherListAssignment:true,teacherClaimsOnlyUnassigned:true,sourceImageBytes:original,storedImageBytes:before,compressionSaving:Math.round((1-before/original)*100)+'%',selectedPdfPages:true,verticalOrder:true,cancelAndCorruptPdf:true,eraserCursors:true,mobilePdfPicker:true,studentSeesImages:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
const sorted=values=>values.sort((a,b)=>a-b);
main().catch(error=>{console.error(error);process.exitCode=1;});
