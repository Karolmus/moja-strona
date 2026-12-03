// Disposable localhost accounts only. No production records are accessed.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{email:'class-exams-'+suffix,display_name:'Nauczyciel podglądu'}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{email:'class-pupil-'+suffix,display_name:'Alicja Nowak'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:student.user.id,title:'Matura – maj 2026'})).board;
    await api(teacher,'/api/boards',{owner_id:student.user.id,title:'Poprzednie zajęcia'});
    const path='/api/boards/'+board.id,source='zadania/mp/2026/maj/2026_cke_p_m.json';
    await api(teacher,path+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'line',x:3400,y:300,width:10,height:10,color:'#202631',stroke:2,points:[0,0,100,5500]}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor(),frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    async function open(account,url){const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');localStorage.setItem('dsBoardTheme','light');},{token:account.token,email:account.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base+url);return page;}
    try{
        const t=await open(teacher,'/tablica.html?board='+board.id);await idle(t);
        for(const width of [390,687,900,1440]){
            await t.setViewportSize({width,height:1000});await frame(t);await t.locator('#boardSelect').click();await t.locator('#boardPickerMenu').waitFor();
            const hit=await t.locator('#boardPickerMenu').evaluate(menu=>{const box=menu.getBoundingClientRect();return !!document.elementFromPoint(box.x+Math.min(100,box.width/2),box.y+Math.min(box.height-10,90))?.closest('#boardPickerMenu');});assert.equal(hit,true,'Menu must be above tabs and tools at '+width);
            if(width===687)await t.screenshot({path:out+'/whiteboard-picker-layers.png',scale:'css'});await t.keyboard.press('Escape');
        }
        await t.locator('#markBoardExam').click();await t.locator(`#boardExamSource option[value="${source}"]`).waitFor({state:'attached'});
        await t.locator('#boardExamSource').selectOption(source);await t.locator('#boardExamDate').fill('2026-01-02');await t.locator('#saveBoardExam').click();await t.locator('#boardExamMessage').filter({hasText:'Zapisano'}).waitFor();
        assert.equal((await api(student,'/api/boards/exam-completions')).exams[0].board_id,board.id);
        await t.screenshot({path:out+'/whiteboard-completed-exam-teacher.png',scale:'css'});await t.locator('[data-close="boardExamDialog"]').click();
        const s=await open(student,'/zadania.html?category=egzaminy');await s.locator('.completed-in-class').waitFor();assert.match(await s.locator('.completed-in-class').innerText(),/02\.01\.2026/);assert.doesNotMatch(await s.locator('.completed-in-class').innerText(),/100%/);
        await s.screenshot({path:out+'/student-completed-class-exam.png',scale:'css'});await s.locator('.completed-in-class').click();await s.waitForURL('**/tablica.html?board='+board.id);await idle(s);
        await t.setViewportSize({width:1440,height:1000});await frame(t);await t.locator('#summonStudent:not(:disabled)').waitFor();
        const target=await t.evaluate(()=>{const stage=Konva.stages[0],container=stage.container(),box=container.getBoundingClientRect();stage.scale({x:1.4,y:1.4});stage.position({x:-4300,y:-1400});container.querySelector('.konvajs-content').dispatchEvent(new WheelEvent('wheel',{clientX:box.left+700,clientY:box.top+400,deltaY:0,bubbles:true,cancelable:true}));
            const bar=document.querySelector('.board-toolbar'),top=bar.offsetTop+bar.offsetHeight+18,bottom=stage.height()-Math.max(70,document.querySelector('.zoom-toolbar').offsetHeight+16);return {x:(stage.width()/2-stage.x())/stage.scaleX(),y:((top+bottom)/2-stage.y())/stage.scaleY()};});
        const summon=t.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith(path+'/live')&&r.postDataJSON()?.summon);await t.locator('#summonStudent').click();const sent=(await summon).postDataJSON().summon;
        assert.ok(Math.abs(sent.x-target.x)<.02&&Math.abs(sent.y-target.y)<.02,JSON.stringify({sent,target}));
        await s.waitForFunction(point=>{const stage=Konva.stages[0],bar=document.querySelector('.board-toolbar'),top=bar.offsetTop+bar.offsetHeight+18,bottom=stage.height()-Math.max(70,document.querySelector('.zoom-toolbar').offsetHeight+16);return Math.abs(stage.x()+point.x*stage.scaleX()-stage.width()/2)<1&&Math.abs(stage.y()+point.y*stage.scaleY()-(top+bottom)/2)<1;},sent);
        const before=(await api(teacher,path)).changes.filter(row=>row.object?.type==='image').length;
        const drop=await t.evaluate(async()=>{const stage=Konva.stages[0],box=stage.container().getBoundingClientRect(),canvas=document.createElement('canvas');canvas.width=240;canvas.height=140;const ctx=canvas.getContext('2d');ctx.fillStyle='#dceffa';ctx.fillRect(0,0,240,140);ctx.fillStyle='#202631';ctx.font='24px Arial';ctx.fillText('Zdjęcie',40,80);const blob=await new Promise(r=>canvas.toBlob(r)),data=new DataTransfer();data.items.add(new File([blob],'zdjecie.png',{type:'image/png'}));
            const event={clientX:box.left+440,clientY:box.top+400,dataTransfer:data,bubbles:true,cancelable:true};stage.container().dispatchEvent(new DragEvent('dragover',event));const marker=document.querySelector('#imageDropTarget').getBoundingClientRect();const expected={x:Math.round((440-stage.x())/stage.scaleX()*100)/100,y:Math.round((400-stage.y())/stage.scaleY()*100)/100};stage.container().dispatchEvent(new DragEvent('drop',event));return {expected,marker:{x:marker.x,y:marker.y},client:{x:event.clientX,y:event.clientY}};});
        assert.ok(Math.abs(drop.marker.x-drop.client.x)<1&&Math.abs(drop.marker.y-drop.client.y)<1);await idle(t);await t.locator('#imageDropTarget').waitFor({state:'hidden'});
        const images=(await api(teacher,path)).changes.filter(row=>row.object?.type==='image');assert.equal(images.length,before+1);assert.deepEqual({x:images.at(-1).object.x,y:images.at(-1).object.y},drop.expected);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,menuAboveOtherPanels:true,teacherMark:true,studentDateAndBoardLink:true,noFakeScore:true,summonToViewportCenter:true,dropPreviewAndExactPosition:true,errors},null,2));
    }catch(error){for(const [i,c] of contexts.entries())await c.pages()[0].screenshot({path:out+`/class-exams-debug-${i}.png`,scale:'css'});throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
