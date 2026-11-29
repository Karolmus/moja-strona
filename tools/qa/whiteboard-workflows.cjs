// Only disposable localhost preview accounts and newly created boards are modified.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.equal(r.status,200);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    const api=async(account,route,data,expected=200)=>{
        const r=await fetch(base+route,{headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
        const body=await r.json();assert.ok([expected].flat().includes(r.status),`${r.status}: ${JSON.stringify(body)}`);return body;
    };
    const tasks=JSON.parse(fs.readFileSync('zadania/kurs/mp/lekcja_9/lekcja_9_funkcja_kwadratowa.json','utf8'));
    const homework=tasks.filter(t=>t.coursePart==='praca_domowa'&&t.contextFile&&!t.teacherGraded).slice(0,2);assert.equal(homework.length,2);
    const source='zadania/kurs/mp/lekcja_9/lekcja_9_funkcja_kwadratowa.json';
    for(const task of homework)await api(student,'/api/progress',{task_id:source+':'+task.file,source_id:source,file:task.file,result:'bad',earned_points:0,max_points:task.maxPoints},201);
    await api(student,'/api/review-tasks',{task_id:source+':'+homework[0].file,source_id:source,file:homework[0].file},[200,201]);
    const board=(await api(teacher,'/api/boards',{title:'Nowe narzędzia i szybkie kropki',owner_id:student.user.id},201)).board,route='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    const open=async(account,url)=>{
        const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
        await page.goto(base+url);return page;
    };
    try{
        const t=await open(teacher,'/tablica.html?board='+board.id);await idle(t);
        await t.locator('#showLessons').click();await t.locator('#materialSource').selectOption('review');
        const reviewId=crypto.createHash('sha256').update(source+':'+homework[0].file).digest('hex').slice(0,32);
        const review=t.locator('.student-task-item').filter({has:t.locator(`input[value="${reviewId}"]`)});
        await review.locator('summary').click();await review.locator('img').nth(1).waitFor();await review.locator('input').check();
        const choose=async(x,y)=>{
            await t.locator('#chooseMaterialPoint').click();
            const p=await t.evaluate(({x,y})=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect();return {x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()};},{x,y});
            await t.mouse.click(p.x,p.y);
        };
        await choose(140,336);await t.locator('#loadLesson').click();await idle(t);
        await t.locator('#lessonMessage').filter({hasText:'Wstawiono:'}).waitFor();
        let saved=(await api(teacher,route)).changes.filter(c=>!c.deleted);
        assert.equal(saved.filter(c=>c.object.type==='pen').length,0,'Choosing an insertion point cannot create a pen mark.');
        assert.ok(saved.some(c=>c.object.type==='header'&&c.object.x===140&&c.object.y===336));
        await t.locator('#materialSource').selectOption('incorrect');
        const badId=crypto.createHash('sha256').update(source+':'+homework[1].file).digest('hex').slice(0,32);
        await t.locator(`.student-task-item input[value="${badId}"]`).check();await choose(700,756);await t.locator('#loadLesson').click();
        await t.locator('#lessonMessage').filter({hasText:'Wstawiono:'}).waitFor();await idle(t);await t.locator('#closeLessons').click();
        saved=(await api(teacher,route)).changes.filter(c=>!c.deleted);assert.equal(saved.filter(c=>c.object.type==='header').length,2);
        await t.locator('#boardCanvas').focus();await t.locator('[data-tool="diagram:axes"]').evaluate(button=>button.click());await idle(t);
        assert.equal(await t.locator('#graphEditor').isVisible(),false);assert.equal(await t.locator('dialog[open]').count(),0);
        await t.locator('#editGraph').click();await t.locator('#graphEditor').waitFor();
        await t.locator('#graphExpression').fill('tg(x)');await t.locator('#submitGraph').click();await idle(t);
        await t.waitForFunction(()=>Konva.stages[0].find('.vertical-asymptote').length>=2);
        await t.locator('#editGraph').click();await t.screenshot({path:path.join(output,'whiteboard-inline-graph-20261128.png')});
        await t.locator('[data-cancel-editor="graph"]').click();assert.equal(await t.locator('#exportBoard').count(),0);
        await t.locator('[data-tool="pen"]').click();await idle(t);await t.mouse.move(90,850);
        await t.evaluate(()=>{
            window.toolbarMutations=[];
            new MutationObserver(records=>window.toolbarMutations.push(...records.filter(r=>r.attributeName==='disabled').map(r=>r.target.id)))
                .observe(document.querySelector('.board-header'),{attributes:true,subtree:true});
            const stage=Konva.stages[0],layer=stage.getLayers()[1],canvas=layer.getCanvas()._canvas,r=layer.getCanvas().getPixelRatio();
            const graph=stage.findOne('.function-curve').getParent().getParent(),position=graph.getAbsolutePosition();
            const x=Math.round(position.x+224*stage.scaleX()-35)*r,y=Math.round(position.y+196*stage.scaleY()-35)*r;
            const baseline=canvas.getContext('2d').getImageData(x,y,70*r,70*r).data;
            window.baselineInk=0;for(let i=3;i<baseline.length;i+=4)if(baseline[i])window.baselineInk++;
            window.inkHashes=[];window.trackPixels=true;
            const step=()=>{if(!window.trackPixels)return;const p=canvas.getContext('2d').getImageData(x,y,70*r,70*r).data;let n=0;for(let i=0;i<p.length;i+=4)n=(Math.imul(n,31)+p[i]+p[i+1]+p[i+2]+p[i+3])>>>0;window.inkHashes.push(n);requestAnimationFrame(step);};
            requestAnimationFrame(step);
        });
        const beforeDots=saved.filter(c=>c.object.type==='pen').length;
        for(let i=0;i<24;i++)await t.mouse.click(80+i*9,850);
        await idle(t);
        const flicker=await t.evaluate(()=>{window.trackPixels=false;return {headerMutations:window.toolbarMutations,pixelStates:new Set(window.inkHashes).size,frames:window.inkHashes.length,baselineInk:window.baselineInk};});
        assert.deepEqual(flicker.headerMutations,[]);assert.equal(flicker.pixelStates,1);assert.ok(flicker.frames>5);assert.ok(flicker.baselineInk>100);
        saved=(await api(teacher,route)).changes.filter(c=>!c.deleted);assert.equal(saved.filter(c=>c.object.type==='pen').length,beforeDots+24);
        const hover=await t.evaluate(()=>new Promise(resolve=>{
            const content=Konva.stages[0].container().querySelector('.konvajs-content'),r=content.getBoundingClientRect();let first,last,index=0;const frames=[];
            const step=at=>{first??=at;if(last)frames.push(at-last);last=at;
                for(let i=0;i<4;i++,index++)content.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',pointerId:1,buttons:0,clientX:r.left+150+index%300,clientY:r.top+350+Math.sin(index/15)*70}));
                if(at-first<1600)requestAnimationFrame(step);else resolve({fps:Math.round(frames.length/(at-first)*1000),p95:frames.sort((a,b)=>a-b)[Math.floor(frames.length*.95)]});};requestAnimationFrame(step);
        }));assert.ok(hover.fps>=45,JSON.stringify(hover));
        await t.setViewportSize({width:390,height:844});await t.waitForFunction(()=>Konva.stages[0].width()===390);
        assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await t.locator('#moreToolsToggle').click();await t.locator('#showLessons').click();
        await t.screenshot({path:path.join(output,'whiteboard-student-tasks-mobile-20261128.png')});
        const school=await api(teacher,'/api/admin/students',{display_name:'Szkolny QA',email:'school-qa-'+Date.now(),password:'local-preview-password',learning_mode:'school',level:'matura_podstawowa'},201);
        const account=await login(school.student.email),pupil=await open(account,'/zadania.html?category=kurs');
        await pupil.waitForFunction(()=>document.querySelector('.main-nav [data-auth-board]')?.hidden===false);
        await pupil.waitForFunction(()=>document.querySelector('[data-category="egzaminy"]')?.classList.contains('active'));
        assert.equal(await pupil.locator('[data-category="kurs"]').isVisible(),false);
        assert.equal(await pupil.locator('[data-category="testy"]').isVisible(),false);
        assert.equal(await pupil.locator('#taskCalculatorsLink').isVisible(),true);
        assert.equal(await pupil.locator('.main-nav a[href="kalkulatory.html"]').count(),0);
        await pupil.screenshot({path:path.join(output,'school-preparation-tasks-20261128.png')});
        const guest=await open(null,'/index.html');await guest.locator('.main-nav').waitFor();assert.equal(await guest.locator('[data-auth-board]').isVisible(),false);
        const panel=await open(teacher,'/admin.html');await panel.locator('#studentLearningMode').waitFor();
        assert.equal(await panel.locator('#studentLearningMode option[value="school"]').count(),1);
        await panel.setViewportSize({width:390,height:844});assert.equal(await panel.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await panel.locator('#studentLearningMode').selectOption('school');
        await panel.locator('#displayName').fill('Szkolny z formularza');await panel.locator('#studentEmail').fill('school-form-qa-'+Date.now());
        await panel.locator('#studentPassword').fill('local-preview-password');
        const created=panel.waitForResponse(r=>r.url()===base+'/api/admin/students'&&r.request().method()==='POST');
        await panel.locator('#studentForm [type="submit"]').click();
        assert.equal((await (await created).json()).student.learning_mode,'school');
        await panel.locator('#credentialsBox.active').waitFor();
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,reviewPreview:true,incorrectHomeworkSelection:true,
            chosenInsertionPoint:true,graphEditorOnRequest:true,tangentAsymptotes:true,noPngExport:true,rapidDots:24,
            stablePixels:flicker,hover,schoolMode:true,authenticatedBoardNav:true,calculatorsInsideTasks:true,mobile:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
