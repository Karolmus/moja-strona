// Uses only local fake accounts and a temporary preview database.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const password='local-preview-password';
async function login(email,secret=password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:secret})});assert.equal(r.status,200);return r.json();}
async function main(){
    const admin=await login('board-preview@example.test'),teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    const api=async(account,route,method='GET',body)=>{
        const response=await fetch(base+route,{method,headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        const data=await response.json();assert.ok(response.ok,route+' '+JSON.stringify(data));return data;
    };
    const board=(await api(teacher,'/api/boards','POST',{title:'Nauczyciel i funkcje',owner_id:student.user.id})).board;
    const route='/api/boards/'+board.id;
    const bytes=fs.readFileSync(path.resolve('zadania/kurs/mp/lekcja_5/zd1.png'));
    const upload=await fetch(base+route+'/images',{method:'POST',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'image/png'},body:bytes});assert.equal(upload.status,201);
    const uploaded=await upload.json(),image=uploaded.image_id,imageHeight=Math.round(400*uploaded.height/uploaded.width*100)/100;
    await api(teacher,route+'/objects','POST',{id:'image-teacher-qa',op_id:crypto.randomUUID(),expected_version:0,
        object:{type:'image',imageId:image,x:84,y:112,width:400,height:imageHeight}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const errors=[],contexts=[];
    const pageFor=async(account,viewport={width:1440,height:1000})=>{
        const context=await browser.newContext({viewport,deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),account.token);
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));return page;
    };
    try{
        const t=await pageFor(teacher),s=await pageFor(student,{width:390,height:844}),a=await pageFor(admin);
        await t.goto(base+'/tablica.html?board='+board.id);await t.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);
        assert.equal(await t.locator('[data-tool="pen"]').getAttribute('aria-pressed'),'true');
        await t.mouse.move(450,500);await t.mouse.down({button:'middle'});await t.mouse.move(600,650,{steps:10});await t.mouse.up({button:'middle'});
        assert.equal(await t.locator('[data-tool="pen"]').getAttribute('aria-pressed'),'true');
        assert.equal((await api(teacher,route)).changes.filter(c=>c.object?.type==='pen').length,0);
        assert.ok(await t.evaluate(()=>{const bar=document.querySelector('.board-toolbar');return Konva.stages[0].y()<=bar.offsetTop+bar.offsetHeight+18;}));
        await t.reload();await t.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);
        await t.locator('#boardImages img').waitFor({state:'visible'});
        const photo=await t.locator('#boardImages img').boundingBox();
        await t.locator('[data-tool="select"]').click();
        await t.mouse.move(photo.x+photo.width/2,photo.y+photo.height/2);await t.mouse.down();await t.mouse.move(photo.x+photo.width/2+70,photo.y+photo.height/2+35,{steps:12});await t.mouse.up();
        await t.waitForFunction(()=>document.querySelector('#boardApp').dataset.pending==='false');
        const moved=(await api(teacher,route)).changes.find(c=>c.id==='image-teacher-qa');
        assert.equal(moved.object.x,154);assert.equal(moved.object.y,147);
        assert.equal(await t.locator('[data-tool="select"]').getAttribute('aria-pressed'),'true');
        await t.locator('#boardCanvas').focus();await t.keyboard.press('s');
        assert.equal(await t.locator('[data-line-style="dashed"]').getAttribute('aria-pressed'),'true');
        await t.locator('#strokeWidth').focus();await t.keyboard.press('End');assert.equal(await t.locator('#strokeValue').textContent(),'12');
        await t.locator('#boardCanvas').focus();await t.locator('[data-tool="diagram:axes"]').evaluate(button=>button.click());await t.locator('#boardApp[data-pending="false"]').waitFor();await t.locator('#editGraph').click();await t.locator('#graphEditor').waitFor();
        await t.locator('#graphExpression').fill('x^2-4');await t.locator('#submitGraph').click();
        await t.waitForFunction(()=>Konva.stages[0].find('.function-curve').length===1);
        await t.waitForFunction(()=>document.querySelector('#boardApp').dataset.pending==='false');
        let graph=(await api(teacher,route)).changes.find(c=>c.object?.functionName==='f');
        await api(teacher,route+'/objects','POST',{id:graph.id,op_id:crypto.randomUUID(),expected_version:graph.version,object:{...graph.object,x:672,y:336}});
        await t.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.x()===672,graph.id);
        await t.locator('#boardCanvas').focus();await t.locator('[data-tool="diagram:axes"]').evaluate(button=>button.click());await t.locator('#boardApp[data-pending="false"]').waitFor();await t.locator('#editGraph').click();await t.locator('#graphEditor').waitFor();
        assert.equal(await t.locator('#graphName').inputValue(),'f');await t.locator('#graphName').fill('g');
        await t.locator('#graphExpression').fill('-f(x)');await t.locator('#submitGraph').click();
        await t.waitForFunction(()=>Konva.stages[0].find('.function-curve').length===2);
        await t.waitForFunction(()=>document.querySelector('#boardApp').dataset.pending==='false');
        graph=(await api(teacher,route)).changes.find(c=>c.object?.functionName==='f');
        const derived=(await api(teacher,route)).changes.find(c=>c.object?.functionName==='g');
        assert.equal(derived.object.expression,'-f(x)');
        await api(teacher,route+'/objects','POST',{id:derived.id,op_id:crypto.randomUUID(),expected_version:derived.version,object:{...derived.object,x:112,y:336}});
        await api(teacher,route+'/objects','POST',{id:graph.id,op_id:crypto.randomUUID(),expected_version:graph.version,object:{...graph.object,expression:'2*x+1'}});
        await t.waitForFunction(id=>{
            const node=Konva.stages[0].findOne('#'+id),curve=node?.findOne('.function-curve'),line=curve?.getChildren().find(c=>c.getClassName()==='Line');if(!line)return false;
            const p=line.points(),x=(p[0]-224)/28,y=(196-p[1])/28;return Math.abs(y-(-2*x-1))<1e-6;
        },derived.id);
        await t.screenshot({path:path.join(output,'whiteboard-teacher-desktop-20261128.png')});
        await t.setViewportSize({width:390,height:844});
        await t.waitForFunction(()=>Konva.stages[0].width()===document.querySelector('#workspace').clientWidth);
        for(const selector of ['[data-tool="hand"]','[data-tool="pen"]','#moreToolsToggle'])assert.equal(await t.locator(selector).isVisible(),true);
        for(const selector of ['#insertCalculator','#showLessons','#toggleGeometry','#strokeWidth'])assert.equal(await t.locator(selector).isVisible(),false);
        await t.screenshot({path:path.join(output,'whiteboard-teacher-mobile-20261128.png')});
        await t.locator('#moreToolsToggle').click();assert.equal(await t.locator('#showLessons').isVisible(),true);assert.equal(await t.locator('#strokeWidth').isVisible(),true);
        await t.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
        await t.screenshot({path:path.join(output,'whiteboard-teacher-mobile-tools-20261128.png')});
        await s.goto(base+'/tablica.html?board='+board.id);await s.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);
        await s.locator('#moreToolsToggle').click();
        for(const selector of ['#showLessons','#insertFormula','#showSheets','[data-tool="text"]'])assert.equal(await s.locator(selector).isVisible(),false);
        await s.locator('#boardCanvas').focus();await s.keyboard.press('t');assert.equal(await s.locator('#textEditor').isVisible(),false);
        await s.screenshot({path:path.join(output,'whiteboard-student-mobile-tools-20261128.png')});
        const legacy=(await api(admin,'/api/boards','POST',{title:'Starszy zapis nad punktem startowym',owner_id:student.user.id})).board;
        await api(admin,'/api/boards/'+legacy.id+'/objects','POST',{id:'legacy-top-text',op_id:crypto.randomUUID(),expected_version:0,
            object:{type:'text',x:40,y:-280,text:'Starszy zapis',fontSize:24,color:'#202631',stroke:2}});
        await s.goto(base+'/tablica.html?board='+legacy.id);
        await s.waitForFunction(()=>{const node=Konva.stages[0]?.findOne('#legacy-top-text');return node&&node.getAbsolutePosition().y>=0&&node.isVisible();});
        await s.mouse.move(100,450);await s.mouse.wheel(0,-900);
        await s.waitForFunction(()=>{const bar=document.querySelector('.board-toolbar');return Konva.stages[0].y()<=bar.offsetTop+bar.offsetHeight+18+280*Konva.stages[0].scaleY();});
        const teacherRequests=[];t.on('request',r=>{if(r.url().includes('/api/admin/'))teacherRequests.push(new URL(r.url()).pathname);});
        await t.goto(base+'/admin.html');await t.locator('#studentTable .student-entry').first().waitFor();
        assert.equal(await t.locator('[data-admin-tab="teachers"]').isVisible(),false);
        for(const tab of ['analytics','prices','messages-prospect'])assert.equal(await t.locator(`[data-admin-tab="${tab}"]`).isVisible(),false);
        const email='qa-pupil-'+Date.now();
        await t.locator('#displayName').fill('Uczeń nauczyciela QA');await t.locator('#studentEmail').fill(email);await t.locator('#studentForm [type="submit"]').click();
        await t.locator('#credentialsBox.active').waitFor();
        const newStudent=(await api(teacher,'/api/admin/students')).students.find(p=>p.email===email);assert.ok(newStudent);assert.equal(newStudent.teacher_id,teacher.user.id);
        await t.locator('#student-toggle-'+newStudent.id).click();await t.locator('.student-account-panel summary').click();
        assert.equal(await t.getByRole('button',{name:'Blokuj',exact:true}).count(),0);
        assert.equal(await t.getByRole('button',{name:'Usuń',exact:true}).count(),0);
        await t.screenshot({path:path.join(output,'teacher-panel-mobile-20261128.png')});
        assert.equal(teacherRequests.some(p=>/analytics|contact-message|site-prices|teachers/.test(p)),false,teacherRequests.join('\n'));
        await a.goto(base+'/admin.html');await a.locator('#studentTable .student-entry').first().waitFor();
        await a.locator('[data-admin-tab="teachers"]').click();await a.locator('.teacher-entry').first().waitFor();
        const teacherEmail='qa-teacher-'+Date.now();
        await a.locator('#teacherForm [name="display_name"]').fill('Nowy nauczyciel QA');await a.locator('#teacherForm [name="email"]').fill(teacherEmail);
        await a.locator('#teacherForm [type="submit"]').click();
        await a.locator('#teacherCredentialsLogin').filter({hasText:teacherEmail}).waitFor();
        const newTeacher=(await api(admin,'/api/admin/teachers')).teachers.find(p=>p.email===teacherEmail);assert.ok(newTeacher);
        const emptyTeacher=await pageFor(await login(teacherEmail,await a.locator('#teacherCredentialsPassword').innerText()),{width:390,height:844});
        await emptyTeacher.goto(base+'/tablica.html');await emptyTeacher.locator('#boardApp').waitFor({state:'visible'});
        assert.equal(await emptyTeacher.locator('#newBoard').isDisabled(),true);
        assert.equal(await emptyTeacher.locator('#addFirstStudent').isVisible(),true);
        const row=a.locator(`.teacher-students > div[data-student-id="${newStudent.id}"]`).first();
        await row.locator(`input[type="checkbox"][value="${newTeacher.id}"]`).check();
        await a.waitForFunction(async({id,teacherId})=>{
            const data=await window.apiFetch('/api/admin/teachers');return data.teachers.some(t=>t.id===teacherId&&t.students.some(s=>s.id===id));
        },{id:newStudent.id,teacherId:newTeacher.id});
        await a.screenshot({path:path.join(output,'admin-teachers-desktop-20261128.png')});
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,teacherPanel:true,adminTeacherCreationAndAssignment:true,
            mobileMinimal:true,studentToolsRestricted:true,namedFunctionsLiveUpdate:true,middleMousePan:true,topBoundary:true,legacyContentReachable:true,imageHoverDrag:true,snappingStrokeSlider:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
