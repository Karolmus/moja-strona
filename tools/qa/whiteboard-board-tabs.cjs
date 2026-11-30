// Local disposable accounts only; never reads or modifies production records.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200);return response.json();}
    async function api(account,path,data){const response=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const created=await api(admin,'/api/admin/teachers',{email:'tab-teacher-'+suffix,display_name:'Karol Musioł'}),teacher=await login(created.teacher.email,created.temporary_password),pupils=[];
    for(const name of ['Aleksandra Kowalska','Jan Nowak','Maja Wiśniewska'])pupils.push(await api(teacher,'/api/admin/students',{email:'calendar-student-tabs-'+pupils.length+'-'+suffix,display_name:name}));
    const a=[],dates=[],topics=['Potęgi i pierwiastki','Funkcja liniowa','Wykres i miejsca zerowe','Postać kanoniczna','Nierówności kwadratowe','Optymalizacja','Powtórka funkcji kwadratowej'];
    for(let i=0;i<7;i++){
        const value=(await api(teacher,'/api/boards',{owner_id:pupils[0].student.id,title:topics[i]})).board;a.push(value);
        dates.push({id:value.id,created_at:`2026-11-${String([3,10,17,20,24,27,30][i]).padStart(2,'0')}T10:00:00+00:00`});
    }
    const b=(await api(teacher,'/api/boards',{owner_id:pupils[1].student.id,title:'Geometria'})).board;
    const seeded=spawnSync('/private/tmp/ds-whiteboard-20261129/bin/python',['tools/qa/whiteboard-calendar-dates.py'],{input:JSON.stringify(dates),encoding:'utf8'});assert.equal(seeded.status,0,seeded.stderr);
    await api(teacher,`/api/boards/${a[6].id}/objects`,{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'text',text:'Funkcja kwadratowa',x:3200,y:280,width:600,height:60,fontSize:30,color:'#202631'}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],posts=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));return page;
    }
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const active=async(page,id)=>{await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,id);await idle(page);};
    const tabIds=page=>page.locator('#boardTabs [data-board-tab]').evaluateAll(items=>items.map(item=>item.dataset.boardTab));
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const t=await open(teacher);t.on('request',request=>{if(new URL(request.url()).pathname==='/api/boards'&&request.method()==='POST')posts.push(request.postDataJSON());});
        await t.goto(base+'/tablica.html?board='+a[6].id);await active(t,a[6].id);
        assert.equal(await t.locator('[data-new-student-board]').count(),3);assert.deepEqual(await tabIds(t),a.slice(2).reverse().map(board=>board.id));
        assert.equal(await t.locator(`[data-board-tab="${a[6].id}"]`).getAttribute('aria-selected'),'true');
        await t.locator(`[data-board-tab="${a[5].id}"]`).click();await active(t,a[5].id);assert.deepEqual(await tabIds(t),a.slice(2).reverse().map(board=>board.id));
        await t.locator(`[data-board-tab="${a[5].id}"]`).press('End');await active(t,a[2].id);
        await t.locator(`[data-board-tab="${a[2].id}"]`).press('ArrowLeft');await active(t,a[3].id);
        let release;const pending=new Promise(resolve=>{release=resolve;}),objectRoute=`**/api/boards/${a[3].id}/objects`;
        await t.route(objectRoute,async route=>{if(route.request().method()==='POST')await pending;await route.continue();});
        const writing=t.waitForRequest(request=>new URL(request.url()).pathname===`/api/boards/${a[3].id}/objects`&&request.method()==='POST');
        await t.locator('[data-tool="pen"]').click();await t.mouse.move(580,650);await t.mouse.down();await t.mouse.move(780,680,{steps:10});await t.mouse.up();await writing;
        await t.locator(`[data-new-student-board="${pupils[1].student.id}"]`).click();assert.equal(posts.length,0);await t.locator('#boardToast').filter({hasText:'Poczekaj na zapisanie'}).waitFor();
        release();await idle(t);await t.unroute(objectRoute);
        await t.route('**/api/boards',async route=>{if(route.request().method()==='POST')await new Promise(resolve=>setTimeout(resolve,500));await route.continue();});
        const plus=t.locator(`[data-new-student-board="${pupils[1].student.id}"]`);await plus.click();
        assert.equal(await plus.isDisabled(),true);assert.equal(await t.locator('#workspace').evaluate(node=>node.inert),true);await plus.evaluate(node=>node.click());
        await t.waitForFunction(old=>{const value=document.querySelector('#boardSelect').value;return value&&value!==old;},a[3].id);await idle(t);
        assert.equal(posts.length,1);assert.equal(posts[0].owner_id,pupils[1].student.id);assert.match(posts[0].title,/^Zajęcia \d{2}\.\d{2}\.\d{4}$/);
        const newB=new URL(t.url()).searchParams.get('board');assert.equal((await api(teacher,`/api/boards/${newB}/info`)).board.owner_id,pupils[1].student.id);
        assert.deepEqual(await tabIds(t),[newB,b.id]);assert.equal(await t.locator(`[data-student="${pupils[1].student.id}"]`).getAttribute('aria-selected'),'true');
        await t.unroute('**/api/boards');
        const plusMaja=t.locator(`[data-new-student-board="${pupils[2].student.id}"]`);await plusMaja.focus();await t.keyboard.press('Space');
        await t.waitForFunction(old=>document.querySelector('#boardSelect').value!==old,newB);await idle(t);
        const newMaja=new URL(t.url()).searchParams.get('board');assert.equal((await api(teacher,`/api/boards/${newMaja}/info`)).board.owner_id,pupils[2].student.id);assert.deepEqual(await tabIds(t),[newMaja]);
        await t.route('**/api/boards',route=>route.request().method()==='POST'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Błąd testowy tworzenia tablicy.'})}):route.continue());
        await t.locator(`[data-new-student-board="${pupils[0].student.id}"]`).click();await t.locator('#boardToast').filter({hasText:'Błąd testowy'}).waitFor();
        await t.waitForFunction(()=>!document.querySelector('[data-new-student-board]').disabled);assert.equal(new URL(t.url()).searchParams.get('board'),newMaja);assert.deepEqual(await tabIds(t),[newMaja]);await t.unroute('**/api/boards');
        await t.locator(`[data-student="${pupils[0].student.id}"]`).click();await active(t,a[6].id);
        await t.locator('#boardToast').waitFor({state:'hidden'});
        const idleMutations=await t.evaluate(()=>new Promise(resolve=>{
            let count=0;const observer=new MutationObserver(records=>{count+=records.length;});
            for(const id of ['studentList','boardTabs'])observer.observe(document.getElementById(id),{attributes:true,childList:true,subtree:true});
            setTimeout(()=>{observer.disconnect();resolve(count);},1800);
        }));assert.equal(idleMutations,0,'Idle polling must not repaint student controls or board tabs.');
        for(const width of [320,390,768,1440]){
            await t.setViewportSize({width,height:1000});await frame(t);
            const layout=await t.evaluate(()=>{const students=document.querySelector('#studentList').getBoundingClientRect(),tabs=document.querySelector('#boardTabs').getBoundingClientRect(),header=document.querySelector('.board-header').getBoundingClientRect(),workspace=document.querySelector('#workspace').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,ordered:students.bottom<=tabs.top+1,workspaceFits:Math.abs(header.bottom-workspace.top)<1};});
            assert.deepEqual(layout,{overflow:false,ordered:true,workspaceFits:true},JSON.stringify({width,layout}));
            if(width===390||width===1440)await t.screenshot({path:out+`/whiteboard-board-tabs-${width}-20261130.png`,scale:'css'});
        }
        const student=await login(pupils[0].student.email,pupils[0].temporary_password),s=await open(student);await s.goto(base+'/tablica.html?board='+a[6].id);await idle(s);
        assert.equal(await s.locator('#studentList').isVisible(),false);assert.equal(await s.locator('#boardTabs').isVisible(),true);assert.equal(await s.locator('[data-new-student-board]').count(),0);
        assert.deepEqual(await tabIds(s),a.slice(2).reverse().map(board=>board.id));
        await s.locator(`[data-board-tab="${a[5].id}"]`).click();await active(s,a[5].id);
        assert.equal(await s.locator(`[data-board-tab="${a[6].id}"]`).getAttribute('data-today'),'true');
        await t.goto(base+'/tablica.html');await t.locator('#boardLibrary').waitFor();assert.equal(await t.locator('#studentList').isVisible(),false);assert.equal(await t.locator('#boardTabs').isVisible(),false);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({plusPerStudent:true,currentAndFourRecentTabs:true,stableTabOrder:true,keyboardTabNavigation:true,keyboardQuickCreation:true,correctStudentOnCreation:true,doubleClickCreatesOnce:true,pendingWorkProtected:true,failureKeepsCurrentBoard:true,noIdleHeaderMutations:true,studentControlsUnchanged:true,calendarUnchanged:true,responsive:true,screenshots:2,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
