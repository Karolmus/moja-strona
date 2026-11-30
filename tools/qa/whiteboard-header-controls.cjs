// Disposable localhost accounts and boards only; access tokens and passwords are not logged.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password='local-preview-password'){
        const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200);return response.json();
    }
    const admin=await login('board-preview@example.test'),teacher=await login('board-teacher@example.test'),suffix=crypto.randomBytes(4).toString('hex');
    async function api(account,route,data){
        const response=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
        const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;
    }
    const pupils=[];
    for(const name of ['Alicja Nowak','Jan Kowalski'])pupils.push(await api(admin,'/api/admin/students',{email:'header-'+pupils.length+'-'+suffix,display_name:name,teacher_ids:[teacher.user.id]}));
    const boards=[];
    for(const [owner,title] of [[0,'Funkcja liniowa'],[0,'Funkcja kwadratowa'],[1,'Geometria']])boards.push((await api(teacher,'/api/boards',{owner_id:pupils[owner].student.id,title:title+' '+suffix})).board);
    const mark=(await api(teacher,`/api/boards/${boards[0].id}/objects`,{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'rect',x:3300,y:200,width:300,height:300,color:'#2563eb',stroke:2}})).change;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));return page;
    }
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const choose=async(page,board)=>{await page.locator('#boardSelect').click();await page.locator(`#boardChoices [data-board="${board.id}"]`).click();await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);await idle(page);};
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html?board='+boards[0].id);await idle(t);
        await t.waitForFunction(key=>!!Konva.stages[0]?.findOne('#'+key),mark.id);
        assert.equal(await t.evaluate(key=>Konva.stages[0].findOne('#'+key).visible(),mark.id),true);
        assert.equal(await t.locator('#studentSelect').count(),0);assert.equal(await t.locator('#studentList').isVisible(),true);
        assert.equal(await t.locator(`[data-student="${pupils[0].student.id}"]`).getAttribute('aria-selected'),'true');
        assert.equal(await t.locator('#boardClock').isVisible(),false);
        assert.equal((await api(teacher,'/api/boards/'+boards[0].id+'/info')).board.lesson_started_at,null);
        const pupil=await login(pupils[0].student.email,pupils[0].temporary_password),s=await open(pupil);
        await s.goto(base+'/tablica.html?board='+boards[0].id);await idle(s);await s.locator('#boardClock').waitFor();assert.equal(await s.locator('#boardStopwatch').isVisible(),false);
        await t.waitForFunction(()=>document.querySelector('#boardStopwatchValue').textContent!=='00:00:00');
        const started=(await api(teacher,'/api/boards/'+boards[0].id+'/info')).board.lesson_started_at;assert.ok(started);
        await choose(t,boards[1]);await choose(t,boards[0]);await t.reload();await idle(t);
        assert.equal((await api(teacher,'/api/boards/'+boards[0].id+'/info')).board.lesson_started_at,started);
        await t.locator(`[data-student="${pupils[1].student.id}"]`).click();await t.waitForFunction(id=>document.querySelector('#boardSelect').value===id,boards[2].id);await idle(t);
        await t.locator(`[data-student="${pupils[0].student.id}"]`).click();await t.waitForFunction(id=>!document.querySelector(`[data-student="${id}"]`).disabled,pupils[0].student.id);await idle(t);await choose(t,boards[0]);
        for(const width of [320,390,768,1440])for(const page of [t,s]){
            await page.setViewportSize({width,height:1000});await frame(page);
            const layout=await page.evaluate(()=>{
                const header=document.querySelector('.board-header').getBoundingClientRect(),left=document.querySelector(innerWidth<=650?'.board-header-navigation':'.board-header-left').getBoundingClientRect(),right=document.querySelector('.board-header-right').getBoundingClientRect();
                const times=document.querySelector('.board-header-times').getBoundingClientRect(),copy=document.querySelector('#copyStudentLink').getBoundingClientRect();
                return {overflow:document.documentElement.scrollWidth>innerWidth,overlap:left.right>right.x+.5&&left.y<right.bottom&&left.bottom>right.y,center:Math.abs(times.x+times.width/2-innerWidth/2),height:header.height,copyWidth:copy.width,workspace:document.querySelector('#workspace').getBoundingClientRect().top};
            });
            assert.equal(layout.overflow,false);assert.equal(layout.overlap,false);assert.ok(layout.center<=1,JSON.stringify({width,layout}));assert.ok(Math.abs(layout.workspace-layout.height)<1);
            if(page===t){assert.ok(width<=650?layout.copyWidth===44:layout.copyWidth<=34);await t.locator('#boardSelect').click();const box=await t.locator('#boardPickerMenu').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+.5);await t.keyboard.press('Escape');}
            if(width===390||width===1440)await page.screenshot({path:out+`/whiteboard-header-${page===t?'teacher':'student'}-${width}-20261129.png`,scale:'css'});
        }
        await t.setViewportSize({width:1440,height:1000});
        for(const scale of [.5,1,2]){
            await t.evaluate(scale=>{const stage=Konva.stages[0];stage.scale({x:scale,y:scale});stage.fire('wheel',{evt:new WheelEvent('wheel',{deltaY:0,deltaX:0,cancelable:true})});},scale);await frame(t);
            const size=await t.locator('#boardPaper').evaluate(el=>getComputedStyle(el).backgroundSize);assert.equal(size,`${28*scale}px ${28*scale}px`);
            await t.mouse.move(1200,600);await t.mouse.wheel(0,1000000);await frame(t);
            const bottom=await t.evaluate(()=>{const stage=Konva.stages[0],boxes=stage.find('Group').filter(n=>n.getAttr('worldBounds')&&n.getAttr('boardType')!=='erase').map(n=>n.getAttr('worldBounds'));
                return {visible:(stage.height()-stage.y())/stage.scaleY(),limit:Math.max(0,...boxes.map(box=>box.y+box.height))+200*28};});
            assert.ok(Math.abs(bottom.visible-bottom.limit)<.1,JSON.stringify({scale,bottom}));
        }
        const a=await open(admin);await a.goto(base+'/admin.html');await a.waitForFunction(()=>adminSessionVerified);await a.locator('[data-admin-tab="boards"]').click();
        const link=a.locator(`.board-storage-open[href="tablica.html?board=${boards[0].id}"]`);await link.waitFor();await link.click();await a.waitForURL('**/tablica.html?board='+boards[0].id);await idle(a);
        assert.equal(await a.locator(`[data-student="${pupils[0].student.id}"]`).getAttribute('aria-selected'),'true');
        await s.locator('#boardLibraryButton').click();await s.locator(`#boardLibraryList [data-board="${boards[0].id}"]`).waitFor();await s.locator(`#boardLibraryList [data-board="${boards[0].id}"]`).click();await idle(s);
        assert.equal(await s.locator('#boardClock').isVisible(),true);assert.equal(await s.locator('#boardStopwatch').isVisible(),false);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({horizontalStudents:true,compactCopy:true,structuredBoardPicker:true,studentClockCentered:true,teacherOnlyStopwatch:true,startsOnStudentJoin:true,timerSurvivesReload:true,gridAtHalfAndDoubleZoom:true,scrollLimit200Cells:true,adminBoardLink:true,studentLibraryLink:true,responsive:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
