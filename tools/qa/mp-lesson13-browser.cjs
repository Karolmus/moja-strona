// Temporary localhost accounts and boards only.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',source='zadania/kurs/mp/lekcja_13/lekcja_13_uklady_rownan.json';
const out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.ok(r.ok);return r.json();}
async function api(user,path,body,method=body?'POST':'GET'){const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+user.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),users=[],suffix=crypto.randomBytes(4).toString('hex');
    for(const [index,full] of [true,true,false].entries()){
        const created=await api(admin,'/api/admin/students',{email:'mp13-'+suffix+'-'+index,display_name:'Podgląd lekcji 13',level:'matura_podstawowa'});
        if(full)await api(admin,'/api/admin/students/'+created.student.id,{full_course_access:true},'PATCH');
        const user=await login(created.student.email,created.temporary_password);users.push(user);
        for(const checkpoint of ['zadania/kurs/mp/test_lekcje_1_6/test_lekcje_1_6.json','zadania/kurs/mp/test_lekcje_7_10/test_lekcje_7_10.json']){
            for(const task of JSON.parse(fs.readFileSync(checkpoint,'utf8')))await api(user,'/api/progress',{source_id:checkpoint,task_id:checkpoint+':'+task.file,file:task.file,result:'bad',earned_points:0,max_points:task.maxPoints,submitted_answer:''});
        }
    }
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(user){
        const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:user.token,email:user.user.email});
        const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));
        await page.goto(base+'/zadania.html?category=kurs');await page.locator('#sourceList').getByText('Lekcja 13',{exact:true}).click();
        await page.waitForFunction(source=>!isTaskLoading&&currentTask?.sourceId===source,source);return page;
    }
    async function select(page,part,file){
        await page.evaluate(({part,file})=>selectCoursePartTask(part,file),{part,file});
        await page.waitForFunction(file=>!isTaskLoading&&currentTask?.file===file&&document.querySelector('#taskImage').complete&&document.querySelector('#taskImage').naturalWidth>1000,file);
    }
    const saved=page=>page.waitForFunction(()=>currentTaskAnswered&&pendingProgressSaveRequests.size===0);
    async function answer(page,values){for(const [i,value] of values.entries())await page.locator('#input-answer-'+i).fill(value);await page.locator('#mcq button[type="submit"]').click();await saved(page);}
    try{
        const page=await open(users[0]);
        for(const task of JSON.parse(fs.readFileSync(source,'utf8')))await select(page,task.coursePart,task.file);
        await select(page,'zadania','5.webp');await page.screenshot({path:out+'/mp-lesson13-graph-desktop.png',fullPage:true,scale:'css'});
        await select(page,'zadania','8.webp');await page.locator('#mcq button').filter({hasText:/^B$/}).click();await page.locator('#mcq button').filter({hasText:/^A$/}).click();await saved(page);
        const wrong=(await api(users[0],'/api/progress/me')).progress.find(p=>p.source_id===source&&p.file==='8.webp');assert.equal(wrong.earned_points,0);assert.equal(wrong.result,'bad');
        const goodPage=await open(users[1]);await select(goodPage,'zadania','8.webp');await goodPage.locator('#mcq button').filter({hasText:/^E$/}).click();await goodPage.locator('#mcq button').filter({hasText:/^B$/}).click();await saved(goodPage);
        assert.equal((await api(users[1],'/api/progress/me')).progress.find(p=>p.source_id===source&&p.file==='8.webp').earned_points,1);
        await select(goodPage,'zadania','4.webp');await answer(goodPage,['5','1']);await select(goodPage,'zadania','7.webp');await answer(goodPage,['(-8;8)']);
        await select(goodPage,'zadania','10.webp');await answer(goodPage,['140 000 zł']);
        const limited=await open(users[2]);assert.equal((await api(users[2],'/api/course-assets/mp/lekcja_13/lekcja_13_uklady_rownan.json')).length,9);assert.notEqual(await limited.evaluate(()=>currentTask.coursePart),'zadania');
        await limited.setViewportSize({width:390,height:844});await select(limited,'praca_domowa','zd3.webp');await answer(limited,['(3;1)']);
        assert.equal(await limited.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await limited.screenshot({path:out+'/mp-lesson13-homework-mobile.png',fullPage:true,scale:'css'});
        const board=(await api(admin,'/api/boards',{owner_id:users[0].user.id,title:'Lekcja 13'})).board;
        const imported=await api(admin,'/api/boards/'+board.id+'/lessons',{course:'mp',lesson:13,section:'zadania'});
        assert.equal(imported.changes.filter(c=>c.object.type==='header').length,11);assert.equal(imported.changes.filter(c=>c.object.type==='image').length,11);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({tasks:20,images:true,multiAnswerAllOrNothing:true,pointInput:true,currencyInput:true,fullAndHomeworkAccess:true,desktopMobile:true,whiteboardImport:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
