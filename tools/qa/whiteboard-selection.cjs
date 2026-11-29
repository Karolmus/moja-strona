// Writes only to a new disposable localhost student and board.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.equal(r.status,200);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),admin=await login('board-preview@example.test');
    const api=async(account,url,data)=>{const r=await fetch(base+url,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const b=await r.json();assert.ok(r.ok,JSON.stringify(b));return b;};
    const person=(await api(teacher,'/api/admin/students',{email:'selection-'+Date.now(),display_name:'Zaznaczanie QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const student=await login(person.email),board=(await api(teacher,'/api/boards',{title:'Zakresy i zaznaczanie',owner_id:person.id})).board;
    const route='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    const open=async account=>{const c=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2,hasTouch:true});contexts.push(c);await c.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));return p;};
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html?board='+board.id);await idle(t);
        await t.locator('#showLessons').click();await t.locator('#lessonCourse').selectOption('mp');await t.locator('#lessonNumber option[value="10"]').waitFor({state:'attached'});
        await t.locator('#lessonNumber').selectOption('10');await t.locator('#lessonSection').selectOption('praca_domowa');
        await t.waitForFunction(()=>document.querySelector('#lessonFrom').options.length>5&&!document.querySelector('#loadLesson').disabled);
        const chooseRange=async(a,b)=>{await t.locator('#lessonFrom').selectOption({index:a});await t.locator('#lessonTo').selectOption({index:b});};
        await chooseRange(1,2);await t.locator('#loadLesson').click();await idle(t);await t.locator('#lessonMessage').filter({hasText:'Wstawiono:'}).waitFor();
        const saved=async()=>(await api(teacher,route)).changes.filter(c=>!c.deleted);
        let initial=await saved(),heads=initial.filter(c=>c.object.type==='header');assert.equal(heads.length,2);assert.equal(heads[0].object.y,0);assert.equal(heads[0].object.x,3080);
        assert.ok(await t.evaluate(head=>Math.abs(Konva.stages[0].x()+(head.x+head.width/2)*Konva.stages[0].scaleX()-innerWidth/2)<1,heads[0].object));
        const group=initial.filter(c=>c.object.groupId===heads[0].id);assert.ok(group.length>=2);
        await t.locator('#closeLessons').click();await t.locator('[data-tool="select"]').click();
        const screen=async(x,y)=>t.evaluate(({x,y})=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect();return{x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()};},{x,y});
        const groupBottom=Math.max(...group.map(c=>c.object.y+c.object.height));
        const from=await screen(heads[0].object.x+900,-4),to=await screen(heads[0].object.x+1,groupBottom+8);
        await t.mouse.move(from.x,from.y);await t.mouse.down();await t.mouse.move(to.x,to.y,{steps:12});await t.mouse.up();
        await t.waitForFunction(()=>Konva.stages[0].findOne('.selection-region')?.visible());
        await t.screenshot({path:path.join(output,'whiteboard-task-group-selection-20261128.png')});
        const dragStart=await screen(heads[0].object.x+400,45);
        await t.mouse.move(dragStart.x,dragStart.y);await t.mouse.down();await t.mouse.move(dragStart.x+140,dragStart.y+84,{steps:12});await t.mouse.up();await idle(t);
        let moved=await saved();for(const before of group){const after=moved.find(c=>c.id===before.id);assert.equal(after.object.x,before.object.x+140);assert.equal(after.object.y,before.object.y+84);}
        for(const before of initial.filter(c=>c.object.groupId!==heads[0].id))assert.deepEqual(moved.find(c=>c.id===before.id).object,before.object);
        await t.locator('#boardCanvas').focus();await t.keyboard.press('Control+z');await idle(t);
        let undone=await saved();for(const before of group)assert.deepEqual(undone.find(c=>c.id===before.id).object,before.object);
        await t.keyboard.press('Control+y');await idle(t);moved=await saved();for(const before of group)assert.equal(moved.find(c=>c.id===before.id).object.x,before.object.x+140);
        await t.keyboard.press('Control+a');await t.waitForFunction(count=>Konva.stages[0].findOne('Transformer').nodes().length===count,moved.length);
        await t.locator('[data-tool="hand"]').click();await t.locator('#boardCanvas').focus();await t.keyboard.press('Meta+a');
        assert.equal(await t.evaluate(()=>Konva.stages[0].findOne('Transformer').nodes().length),moved.length);
        await t.locator('#insertFormula').click();await t.locator('#mathInput').fill('x+1');await t.locator('#mathInput').press('Meta+a');
        assert.deepEqual(await t.locator('#mathInput').evaluate(input=>[input.selectionStart,input.selectionEnd]),[0,3]);
        await t.locator('[data-cancel-editor="math"]').click();
        await t.reload();await t.waitForFunction(id=>!!Konva.stages[0]?.findOne('#'+id),heads[0].id);
        const restored=await t.evaluate(head=>({x:Konva.stages[0].x(),scale:Konva.stages[0].scaleX(),width:innerWidth,head}),moved.find(c=>c.id===heads[0].id).object);
        assert.ok(Math.abs(restored.x+(restored.head.x+restored.head.width/2)*restored.scale-restored.width/2)<1,JSON.stringify(restored));
        await t.locator('#showLessons').click();await t.locator('#lessonNumber option[value="10"]').waitFor({state:'attached'});await t.locator('#lessonNumber').selectOption('10');await t.locator('#lessonSection').selectOption('praca_domowa');
        await t.waitForFunction(()=>document.querySelector('#lessonFrom').options.length>5&&!document.querySelector('#loadLesson').disabled);await chooseRange(3,3);
        const bottom=Math.max(...moved.map(c=>c.object.y+c.object.height));await t.locator('#loadLesson').click();await idle(t);
        let all=await saved();const appended=all.filter(c=>c.object.type==='header'&&!heads.some(h=>h.id===c.id));assert.equal(appended.length,1);assert.ok(appended[0].object.y>=bottom+112);
        await chooseRange(4,4);await t.locator('#chooseMaterialPoint').click();assert.equal(await t.locator('#lessonPanel').isVisible(),false);
        const chosen=await t.evaluate(()=>{const s=Konva.stages[0];return{x:Math.min(DSWhiteboardModel.boardWidth-840,Math.round(((850-s.x())/s.scaleX())/28)*28),y:Math.max(0,Math.round(((460-s.y())/s.scaleY())/28)*28)};});
        const canvas=await t.locator('#boardCanvas').boundingBox();await t.mouse.click(canvas.x+850,canvas.y+460);
        assert.equal(await t.locator('#lessonPanel').isVisible(),true);await t.locator('#loadLesson').click();await idle(t);
        all=await saved();const custom=all.filter(c=>c.object.type==='header'&&!moved.some(h=>h.id===c.id)&&c.id!==appended[0].id);assert.equal(custom.length,1);
        assert.equal(custom[0].object.x,chosen.x);assert.equal(custom[0].object.y,chosen.y);assert.equal(await t.locator('#materialPointLabel').textContent(),'Automatycznie');
        await t.locator('#closeLessons').click();await t.mouse.move(700,700);await t.mouse.wheel(-100000,0);await t.waitForTimeout(80);assert.equal(await t.evaluate(()=>Konva.stages[0].x()),0);
        await t.mouse.wheel(100000,0);await t.waitForTimeout(80);assert.equal(await t.evaluate(()=>Konva.stages[0].x()),1440-7000);
        assert.equal(await t.locator('#imageMoveHandle').count(),0);
        for(const [account,expected] of [[teacher,['Strona główna','Zadania','Tablica','Mój panel']],[student,null],[admin,null]]){
            const page=await open(account);await page.goto(base+'/index.html');await page.waitForFunction(()=>document.querySelector('.main-nav [data-auth-panel]')?.hidden===false);
            const links=await page.locator('.main-nav a:visible').allTextContents();
            if(expected){assert.deepEqual(links.map(s=>s.trim()),expected);assert.equal(await page.locator('[data-auth-logout]').isVisible(),false);assert.equal(await page.locator('[data-auth-user]').isVisible(),false);}
            else if(account===student){assert.equal(await page.locator('[data-auth-panel]').innerText(),'Konto');assert.ok(links.some(s=>s.includes('Zapisy')));assert.ok(links.includes('Kontakt'));assert.equal(await page.locator('[data-auth-logout]').isVisible(),true);}
            else assert.match(await page.locator('[data-auth-panel]').innerText(),/Mój panel/);
        }
        const pupil=await open(student);await pupil.setViewportSize({width:390,height:844});await pupil.goto(base+'/tablica.html?board='+board.id);await idle(pupil);await pupil.locator('#boardHologram').waitFor({state:'hidden'});
        const studentHead=(await saved()).find(c=>c.id===heads[0].id).object;
        assert.ok(await pupil.evaluate(head=>{const s=Konva.stages[0],left=s.x()+head.x*s.scaleX(),right=left+head.width*s.scaleX();return left>=15&&right<=innerWidth-15&&Math.abs((left+right)/2-innerWidth/2)<1;},studentHead));
        await pupil.screenshot({path:path.join(output,'whiteboard-centered-task-mobile-20261129.png')});
        await pupil.locator('#moreToolsToggle').click();await pupil.locator('[data-tool="select"]').click();await pupil.locator('#moreToolsToggle').click();
        await pupil.locator('#fitBoard').click();await pupil.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const touch=await pupil.context().newCDPSession(pupil),current=(await saved()).filter(c=>c.object.groupId===heads[0].id);
        const positions=await pupil.evaluate(group=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect(),head=group.find(c=>c.object.type==='header').object,bottom=Math.max(...group.map(c=>c.object.y+c.object.height)),p=(x,y)=>({x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()});return{from:p(head.x+850,head.y-3),to:p(head.x-4,bottom+4),drag:p(head.x+400,head.y+28)};},current);
        const touchDrag=async(from,to)=>{await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...from,id:1}]});for(let i=1;i<=8;i++)await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from.x+(to.x-from.x)*i/8,y:from.y+(to.y-from.y)*i/8,id:1}]});await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});};
        await touchDrag(positions.from,positions.to);await pupil.waitForFunction(()=>Konva.stages[0].findOne('.selection-region').visible());
        await touchDrag(positions.drag,{x:positions.drag.x+25,y:positions.drag.y+20});await idle(pupil);await touch.detach();
        const touched=await saved(),delta=touched.find(c=>c.id===heads[0].id).object.x-current.find(c=>c.id===heads[0].id).object.x;assert.ok(delta>0);
        for(const c of current)assert.equal(touched.find(after=>after.id===c.id).object.x-c.object.x,delta);
        assert.equal(await pupil.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,range:true,centered:true,centeredOnReload:true,selectAllCtrlAndCmd:true,nativeTextSelection:true,emptyAtTop:true,appendBelow:true,chosenPoint:true,groupMoveAndUndo:true,boundaries:true,roleNavigation:true,mobileStudent:true,errors},null,2));
    }finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
