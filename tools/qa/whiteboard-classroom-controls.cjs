// Disposable localhost accounts only; includes a student using their permanent link without login.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const created=await api(admin,'/api/admin/teachers',{email:'classroom-teacher-'+suffix,display_name:'Karol Musioł'}),teacher=await login(created.teacher.email,created.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{email:'calendar-student-classroom-'+suffix,display_name:'Alicja Nowak'}),student=await login(pupil.student.email,pupil.temporary_password),boards=[];
    for(let i=0;i<7;i++)boards.push((await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:i===6?'Funkcja kwadratowa':'Lekcja '+(i+1)})).board);
    const dates=boards.slice(0,6).map((board,index)=>({id:board.id,created_at:new Date(Date.now()-(7-index)*86400000).toISOString()}));
    const seeded=spawnSync('/private/tmp/ds-whiteboard-20261129/bin/python',['tools/qa/whiteboard-calendar-dates.py'],{input:JSON.stringify(dates),encoding:'utf8'});assert.equal(seeded.status,0,seeded.stderr);
    const board=boards[6];await api(teacher,'/api/boards/'+board.id+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'text',text:'Miejsce do wspólnej pracy',x:3400,y:8200,width:500,height:50,fontSize:24,color:'#202631'}});
    const link=(await api(teacher,`/api/boards/students/${pupil.student.id}/access-link`,{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];let teacherFrames=[];
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const restored=page=>page.waitForFunction(()=>Konva.stages[0]?.find('Group').some(node=>node.getAttr('boardType')==='text'));
    async function open(account,fragment=''){
        const context=await browser.newContext({viewport:{width:1280,height:1000},deviceScaleFactor:2});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
        await page.goto(base+'/tablica.html?board='+board.id+fragment);await idle(page);await restored(page);return page;
    }
    const camera=page=>page.evaluate(()=>({position:Konva.stages[0].position(),scale:Konva.stages[0].scaleX()}));
    const view=async(page,scale,x,y)=>{await page.evaluate(({scale,x,y})=>{const s=Konva.stages[0];s.scale({x:scale,y:scale});s.position({x:s.width()/2-x*scale,y:s.height()/2-y*scale});s.fire('wheel',{evt:new WheelEvent('wheel',{deltaX:0,deltaY:0,cancelable:true})});},{scale,x,y});};
    async function waitStudents(){for(let i=0;i<100;i++){if(teacherFrames.filter(frame=>frame.role==='student').length>=2)return;await delay(50);}assert.fail('Both student sessions must be visible to the teacher.');}
    async function point(page,x=650,y=400){const box=await page.locator('#boardCanvas').boundingBox();await page.mouse.move(x,box.y+y);await delay(60);return page.evaluate(()=>{const s=Konva.stages[0],p=s.getPointerPosition();return {x:(p.x-s.x())/s.scaleX(),y:(p.y-s.y())/s.scaleY()};});}
    async function atTarget(page,target){await page.waitForFunction(target=>{
        const s=Konva.stages[0],bar=document.querySelector('.board-toolbar'),top=bar.offsetTop+bar.offsetHeight+18,bottom=Math.max(top,s.height()-Math.max(70,document.querySelector('.zoom-toolbar').offsetHeight+16));
        return Math.abs(s.x()+target.x*s.scaleX()-s.width()/2)<1&&Math.abs(s.y()+target.y*s.scaleY()-(top+bottom)/2)<1;
    },target);}
    try{
        const t=await open(teacher);t.on('response',async response=>{if(new URL(response.url()).pathname.endsWith('/live'))try{teacherFrames=(await response.json()).frames;}catch(_error){}});
        if(await t.locator('#geometryToolbar').isVisible())await t.locator('#toggleGeometry').click();
        const s=await open(student),g=await open(null,'#access='+link);await waitStudents();
        assert.equal(await s.locator('#summonStudent').isVisible(),false);assert.equal(await g.locator('#summonStudent').isVisible(),false);
        assert.equal(await s.locator('#boardTabs').isVisible(),true);assert.equal(await g.locator('#boardTabs [data-board-tab]').count(),5);
        const today=s.locator(`[data-board-tab="${board.id}"]`);assert.equal(await today.getAttribute('data-today'),'true');assert.match(await today.innerText(),/Dzisiaj/);
        await s.locator(`[data-board-tab="${boards[5].id}"]`).click();await s.waitForFunction(id=>document.querySelector('#boardSelect').value===id,boards[5].id);await idle(s);
        await s.locator(`[data-board-tab="${board.id}"]`).click();await s.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);await idle(s);await restored(s);await waitStudents();
        assert.equal(await t.locator('#teacherClock').isVisible(),true);assert.equal(await s.locator('#teacherClock').isVisible(),false);
        const clock=await t.locator('#teacherClock').evaluate(node=>{const elapsed=document.querySelector('#boardStopwatchValue');return {text:node.textContent,below:node.getBoundingClientRect().top>=elapsed.getBoundingClientRect().bottom,font:parseFloat(getComputedStyle(node).fontSize),elapsedFont:parseFloat(getComputedStyle(elapsed).fontSize)};});
        assert.match(clock.text,/^\d{2}:\d{2}:\d{2}$/);assert.ok(clock.below&&clock.font<clock.elapsedFont);
        await view(s,.75,1800,1000);await view(g,1.25,2300,2000);const target=await point(t);
        await s.locator('.peer-board-cursor span').filter({hasText:'Karol'}).waitFor();
        assert.equal(await s.locator('.peer-board-cursor span').filter({hasText:'Karol'}).innerText(),'Karol');
        const opacity=await s.locator('.peer-board-cursor span').first().evaluate(node=>parseFloat(getComputedStyle(node).opacity));assert.ok(opacity>.25&&opacity<.8);
        await t.locator('#summonStudent').click();await atTarget(s,target);await atTarget(g,target);
        assert.equal((await camera(s)).scale,.75);assert.equal((await camera(g)).scale,1.25);assert.equal(await s.locator('#followTeacher').getAttribute('aria-pressed'),'false');
        await view(s,.75,1800,1000);const independent=await camera(s);await point(t,700,420);await delay(650);assert.deepEqual(await camera(s),independent);
        await g.reload();await idle(g);await restored(g);await view(g,1.25,2300,2000);const reloaded=await camera(g);await delay(600);assert.deepEqual(await camera(g),reloaded);await waitStudents();
        await s.locator('[data-tool="pen"]').click();const box=await s.locator('#boardCanvas').boundingBox();await s.mouse.move(260,box.y+350);await s.mouse.down();await s.mouse.move(340,box.y+360,{steps:8});
        const during=await camera(s);const target2=await point(t,750,450);await t.locator('#summonStudent').click();await atTarget(g,target2);await delay(150);assert.deepEqual(await camera(s),during);
        await s.locator(`[data-board-tab="${boards[5].id}"]`).evaluate(node=>node.click());assert.equal(new URL(s.url()).searchParams.get('board'),board.id);
        await s.mouse.move(380,box.y+370,{steps:4});await s.mouse.up();await idle(s);await atTarget(s,target2);
        await t.locator('[data-tool="pen"]').click();const teacherBox=await t.locator('#boardCanvas').boundingBox();
        for(let i=0;i<20;i++)await t.mouse.click(200+i*24,teacherBox.y+400);
        await idle(t);const snapshot=await api(teacher,'/api/boards/'+board.id),pens=snapshot.changes.filter(item=>item.object?.type==='pen'),dots=pens.filter(item=>item.object.points.every(value=>value===0));
        assert.equal(pens.length,21);assert.equal(dots.length,20);
        const visible=await t.evaluate(ids=>ids.every(id=>{const path=Konva.stages[0].findOne('#'+id)?.find('Path')[0],box=path?.getSelfRect();return box&&box.width>1&&box.height>1;}),dots.map(item=>item.id));assert.equal(visible,true);
        for(const [role,page] of [['teacher',t],['student',s]]){
            await page.setViewportSize({width:390,height:900});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:out+`/whiteboard-classroom-${role}.png`,scale:'css'});
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({firstNameOnly:true,translucentName:true,teacherClockBelowStopwatch:true,studentRecentTabs:true,todayHighlighted:true,summonLoggedInAndLinkStudent:true,oneShot:true,zoomPreserved:true,noReplayAfterReload:true,writingProtected:true,twentyClicksTwentyVisibleDots:true,mobile:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
