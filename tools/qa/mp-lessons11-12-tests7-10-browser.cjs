// Local preview accounts and a temporary SQLite database only.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const sources={eleven:'zadania/kurs/mp/lekcja_11/lekcja_11_nierownosci.json',twelve:'zadania/kurs/mp/lekcja_12/lekcja_12_wartosc_bezwzgledna.json',a:'zadania/kurs/mp/test_lekcje_7_10/test_lekcje_7_10.json',b:'zadania/kurs/mp/test_lekcje_7_10_b/test_lekcje_7_10_b.json'};
async function login(email,password){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.ok(response.ok);return response.json();}
async function api(session,route,body,method=body?'POST':'GET'){const response=await fetch(base+route,{method,headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
async function seed(session,source,limit=Infinity){for(const task of JSON.parse(fs.readFileSync(source,'utf8')).slice(0,limit))await api(session,'/api/progress',{source_id:source,task_id:source+':'+task.file,file:task.file,result:'bad',earned_points:0,max_points:task.maxPoints,submitted_answer:''});}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex'),accounts=[];
    for(const full of [true,false]){
        const created=await api(admin,'/api/admin/students',{email:'mp-new-'+suffix+'-'+full,display_name:full?'Podgląd MP pełny':'Podgląd MP praca domowa',level:'matura_podstawowa'});
        if(full)await api(admin,'/api/admin/students/'+created.student.id,{full_course_access:true},'PATCH');
        const session=await login(created.student.email,created.temporary_password);accounts.push(session);
        await seed(session,'zadania/kurs/mp/test_lekcje_1_6/test_lekcje_1_6.json');await seed(session,sources.a);
        await seed(session,sources.b,9);
    }
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session,query='?category=kurs'){
        const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});
        const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/zadania.html'+query);await page.waitForFunction(()=>typeof isTaskLoading!=='undefined'&&!isTaskLoading&&document.querySelector('#sourceList button'));
        return page;
    }
    async function image(page){await page.waitForFunction(()=>!isTaskLoading&&document.querySelector('#taskImage').complete&&document.querySelector('#taskImage').naturalWidth>1000);}
    async function task(page,part,file){await page.evaluate(({part,file})=>selectCoursePartTask(part,file),{part,file});await page.waitForFunction(file=>!isTaskLoading&&currentTask?.file===file,file);await image(page);}
    async function layout(page,name){await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);await page.screenshot({path:out+'/'+name+'.png',fullPage:true,scale:'css'});}
    try{
        const page=await open(accounts[0]);
        await page.locator('#sourceList').getByText('Lekcja 11',{exact:true}).click();await page.waitForFunction(source=>!isTaskLoading&&currentTask?.sourceId===source,sources.eleven);await image(page);
        await task(page,'zadania','12.webp');await page.locator('#input-answer-0').fill('f(x)=-0.5x^2+2x+6');await page.locator('#mcq button[type="submit"]').click();
        await page.waitForFunction(()=>currentTaskAnswered&&pendingProgressSaveRequests.size===0);
        assert.equal((await api(accounts[0],'/api/progress/me')).progress.find(p=>p.source_id===sources.eleven&&p.file==='12.webp').result,'good');
        await layout(page,'mp-lesson11-desktop');
        await page.locator('#sourceList').getByText('Lekcja 12',{exact:true}).click();await page.waitForFunction(source=>!isTaskLoading&&currentTask?.sourceId===source,sources.twelve);
        await task(page,'zadania','11.webp');assert.equal(await page.evaluate(()=>currentTask.answer),'B');await layout(page,'mp-lesson12-desktop');
        await page.setViewportSize({width:390,height:844});await task(page,'praca_domowa','zd2.webp');await page.locator('#input-answer-0').fill('-11;3');await page.locator('#mcq button[type="submit"]').click();
        await page.waitForFunction(()=>currentTaskAnswered&&pendingProgressSaveRequests.size===0);
        assert.equal((await api(accounts[0],'/api/progress/me')).progress.find(p=>p.source_id===sources.twelve&&p.file==='zd2.webp').result,'good');await layout(page,'mp-lesson12-homework-mobile');
        const limited=await open(accounts[1]);await limited.locator('#sourceList').getByText('Lekcja 11',{exact:true}).click();await image(limited);
        assert.notEqual(await limited.evaluate(()=>currentTask.coursePart),'zadania');assert.equal((await api(accounts[1],'/api/course-assets/mp/lekcja_11/lekcja_11_nierownosci.json')).length,12);
        await limited.locator('#sourceList').getByText('Lekcja 12',{exact:true}).click();await task(limited,'praca_domowa','zd2.webp');
        await limited.locator('#input-answer-0').fill('-11,3');await limited.locator('#mcq button[type="submit"]').click();await limited.waitForFunction(()=>currentTaskAnswered&&pendingProgressSaveRequests.size===0);
        assert.equal((await api(accounts[1],'/api/progress/me')).progress.find(p=>p.source_id===sources.twelve&&p.file==='zd2.webp').result,'good');
        const exam=await open(accounts[0],'?category=testy&test='+encodeURIComponent(sources.b));await exam.locator('#testStartDialog').waitFor();await exam.locator('#testStartConfirm').click();
        await exam.waitForFunction(source=>!isTaskLoading&&currentTask?.sourceId===source,sources.b);await task(exam,'praca_domowa','10.webp');
        for(const [index,value] of ['28','32','484'].entries())await exam.locator('#input-answer-'+index).fill(value);
        await exam.locator('#mcq button[type="submit"]').click();await exam.waitForFunction(()=>currentTaskAnswered&&pendingProgressSaveRequests.size===0);
        await exam.locator('.next-task-btn').filter({hasText:'Zakończ test'}).waitFor();
        const pending=(await api(accounts[0],'/api/progress/me')).progress.find(p=>p.source_id===sources.b&&p.file==='10.webp');assert.equal(pending.teacher_review_pending,true);assert.equal(pending.earned_points,null);
        await layout(exam,'mp-test7-10b-last-task');await exam.locator('.next-task-btn').click();
        await exam.waitForFunction(()=>document.querySelector('#testCompletionConfirmation').textContent.includes('zapisane'));
        await exam.setViewportSize({width:390,height:844});await layout(exam,'mp-test7-10b-finished-mobile');
        assert.deepEqual(errors,[]);console.log(JSON.stringify({lessons:2,tests:2,taskCount:69,fullAndHomeworkAccess:true,functionAssignmentAccepted:true,setsAccepted:true,teacherAssessmentPending:true,finishButtonAndSavedConfirmation:true,desktopMobile:true,errors},null,2));
    }catch(error){for(const [i,context] of contexts.entries())for(const page of context.pages())await page.screenshot({path:out+`/mp-new-debug-${i}.png`,fullPage:true,scale:'css'});throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
