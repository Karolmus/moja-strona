// Disposable localhost accounts only. No production data or credentials in the output.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})});
    assert.equal(login.status,200);const admin=await login.json(),suffix=crypto.randomBytes(4).toString('hex');
    async function api(route,body,method=body?'POST':'GET'){
        const r=await fetch(base+route,{method,headers:{Authorization:'Bearer '+admin.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        const result=await r.json();assert.ok(r.ok,JSON.stringify(result));return result;
    }
    const teacherAccount=await api('/api/admin/teachers',{display_name:'Anna Kowalska',email:'roster-teacher-'+suffix}),teacher=teacherAccount.teacher;
    const pupilAccount=await api('/api/admin/students',{display_name:'Alicja Nowak',email:'roster-pupil-'+suffix,level:'matura_podstawowa'}),pupil=pupilAccount.student;
    const second=(await api('/api/admin/students',{display_name:'Jan Zieliński',email:'roster-second-'+suffix,level:'egzamin_osmoklasisty'})).student;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']}),errors=[];
    await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:admin.token,email:admin.user.email});
    const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));
    const idle=()=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const entry=()=>page.locator(`.teacher-entry[data-teacher-id="${teacher.id}"]`);
    try{
        await page.goto(base+'/admin.html');await page.locator('#student-toggle-'+pupil.id).waitFor();await page.locator('[data-admin-tab="teachers"]').click();
        await entry().waitFor();await entry().locator('.teacher-assignment-panel > summary').click();
        const search=entry().locator('[type="search"]');await search.fill('roster-');
        await entry().locator(`input[value="${pupil.id}"]`).check();await entry().locator(`input[value="${second.id}"]`).check();
        const assigned=page.waitForResponse(r=>r.url().endsWith(`/api/admin/teachers/${teacher.id}/students`)&&r.request().method()==='POST');
        await entry().getByRole('button',{name:'Przypisz zaznaczonych (2)',exact:true}).click();assert.equal((await assigned).status(),200);
        await entry().locator(`.teacher-student-row[data-student-id="${pupil.id}"]`).waitFor();
        assert.deepEqual(await entry().locator('.teacher-student-group').evaluateAll(groups=>groups.map(group=>group.dataset.level)),['egzamin_osmoklasisty','matura_podstawowa']);
        await entry().locator('[data-action="copy-credentials"]').click();
        await entry().getByText('Skopiowano dane logowania.',{exact:true}).waitFor();
        const copied=await page.evaluate(()=>navigator.clipboard.readText());assert.match(copied,/Login: roster-teacher-/);assert.match(copied,/Hasło: .+/);assert.match(copied,/\/login.html/);
        for(const width of [320,390,768,1440]){
            await page.setViewportSize({width,height:1000});await frame();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390||width===1440)await entry().screenshot({path:path.join(out,`teacher-roster-${width}.png`),scale:'css'});
        }
        await page.setViewportSize({width:1440,height:1000});
        const board=(await api('/api/boards',{owner_id:pupil.id,title:'Sprawdzenie interfejsu'})).board;
        await page.goto(base+'/tablica.html?board='+board.id);await idle();
        await page.locator('[data-tool="pen"]').click();
        for(let i=0;i<30;i++)await page.mouse.click(220+(i%15)*16,510+Math.floor(i/15)*18,{delay:2});
        await idle();
        const saved=await api('/api/boards/'+board.id);assert.equal(saved.changes.filter(change=>change.object?.type==='pen').length,30);
        const visibleDots=await page.evaluate(()=>{
            const stage=Konva.stages[0],layer=stage.getLayers()[1],ctx=layer.getCanvas().getContext()._context,ratio=layer.getCanvas().getPixelRatio();
            return Array.from({length:30},(_,i)=>ctx.getImageData(Math.round((220+i%15*16)*ratio),Math.round((510+Math.floor(i/15)*18-document.querySelector('#workspace').getBoundingClientRect().top)*ratio),1,1).data[3]>0).filter(Boolean).length;
        });assert.equal(visibleDots,30);
        for(const scale of [.15,.37,.64,1,1.25,2.1]){
            await page.evaluate(scale=>Konva.stages[0].scale({x:scale/1.25,y:scale/1.25}),scale);await page.locator('#zoomIn').click();await frame();
            const grid=await page.evaluate(()=>{
                const stage=Konva.stages[0],canvas=document.querySelector('#boardGrid'),ctx=canvas.getContext('2d'),ratio=canvas.width/stage.width(),step=28*stage.scaleX();
                const start=Math.ceil((Math.max(0,stage.x())-stage.x())/step)+1,end=Math.floor((Math.min(stage.width(),stage.x()+7000*stage.scaleX())-stage.x())/step)-1;
                const checks=[start,Math.floor((start+end)/2),end].map(k=>{
                    const x=(stage.x()+k*step)*ratio,y=100*ratio;
                    return [-1,0,1].some(dx=>ctx.getImageData(Math.floor(x)+dx,Math.floor(y),1,1).data[3]>30);
                });return {scale:stage.scaleX(),checks};
            });assert.ok(Math.abs(grid.scale-scale)<1e-8);assert.ok(grid.checks.every(Boolean),JSON.stringify(grid));
        }
        await page.locator('#zoomValue').click();await page.locator('#colorToggle').click();await page.locator('#colorPalette:popover-open').waitFor();
        await page.locator('#colorPalette [data-color="#dc2626"]').click();assert.equal(await page.locator('#colorPalette').isVisible(),false);
        assert.equal(await page.locator('#currentColor').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(220, 38, 38)');
        await page.locator('#insertCalculator').click();const calc=page.locator('.shared-calculator');await calc.waitFor();
        const key=label=>calc.getByRole('button',{name:label,exact:true});
        for(const label of ['1','2',',','5','+','0',',','5','='])await key(label).click();
        await calc.locator('.calculator-result').filter({hasText:'13'}).waitFor();
        const zero=await key('0').boundingBox(),comma=await key(',').boundingBox();assert.ok(Math.abs(zero.y-comma.y)<1&&comma.x>zero.x);
        await idle();await page.screenshot({path:path.join(out,'whiteboard-dots-calculator.png'),scale:'css'});
        await page.locator('#showStudentWork').click();const preview=page.frameLocator('#studentWorkFrame');
        await preview.locator('#student-toggle-'+pupil.id+'[aria-expanded="true"]').waitFor();
        assert.equal(await preview.locator('.student-entry').count(),1);assert.equal(await preview.locator('#studentForm').isVisible(),false);
        await page.screenshot({path:path.join(out,'whiteboard-student-work.png'),scale:'css'});
        await page.locator('#studentWorkDialog [aria-label="Zamknij podgląd"]').click();await page.waitForFunction(()=>document.querySelector('#studentWorkFrame').getAttribute('src')==='about:blank');
        for(const width of [320,390,768]){
            await page.setViewportSize({width,height:1000});await frame();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            assert.ok(await page.locator('.student-item button').first().evaluate(button=>button.getBoundingClientRect().height<=32));
            const more=page.locator('#moreToolsToggle');if(await more.isVisible()&&await more.getAttribute('aria-expanded')!=='true')await more.click();
            await page.locator('#colorToggle').click();await page.locator('#colorPalette:popover-open').waitFor();
            const palette=await page.locator('#colorPalette').boundingBox();assert.ok(palette.x>=0&&palette.x+palette.width<=width&&palette.y>=0&&palette.y+palette.height<=1000);
            await page.locator('#colorPalette [data-color="#2563eb"]').click();
            await page.locator('#showStudentWork').click();await preview.locator('#student-toggle-'+pupil.id+'[aria-expanded="true"]').waitFor();
            assert.equal(await preview.locator('body').evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390)await page.screenshot({path:path.join(out,'whiteboard-student-work-mobile.png'),scale:'css'});
            await page.locator('#studentWorkDialog [aria-label="Zamknij podgląd"]').click();await page.waitForFunction(()=>document.querySelector('#studentWorkFrame').getAttribute('src')==='about:blank');
        }
        await page.setViewportSize({width:1440,height:1000});
        await page.locator('#showLessons').click();await page.locator('#lessonCourse').selectOption('mp');await page.locator('#lessonNumber').selectOption('6');
        await page.locator('#lessonSection').selectOption('praca_domowa');await page.locator('#loadLesson:not(:disabled)').waitFor();
        const options=await page.locator('#lessonFrom option').evaluateAll(options=>options.map(option=>option.value));
        await page.locator('#lessonFrom').selectOption(options[1]);await page.locator('#lessonTo').selectOption(options.at(-1));
        await page.locator('#loadLesson').click();await page.locator('#boardPickerTitle').filter({hasText:'kontynuacja'}).waitFor();await idle();
        await page.locator('#lessonFrom').selectOption(options[0]);await page.locator('#loadLesson').click();
        await page.waitForFunction(()=>document.querySelector('#boardPickerTitle').textContent.toLowerCase()==='procenty i lokaty');await idle();
        for(const [role,account,user] of [['teacher',teacherAccount,teacher],['student',pupilAccount,pupil]]){
            const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email,password:account.temporary_password})});
            assert.equal(response.status,200);const session=await response.json(),other=await browser.newContext({viewport:{width:390,height:900}});
            try{
                await other.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:user.email});
                const boardPage=await other.newPage();boardPage.on('pageerror',error=>errors.push(error.message));await boardPage.goto(base+'/tablica.html?board='+board.id);await boardPage.locator('#boardApp[data-pending="false"]').waitFor();
                assert.equal(await boardPage.locator('#showStudentWork').isVisible(),role==='teacher');
                if(role==='teacher'){
                    await boardPage.locator('#showStudentWork').click();const work=boardPage.frameLocator('#studentWorkFrame');
                    await work.locator('#student-toggle-'+pupil.id+'[aria-expanded="true"]').waitFor();assert.equal(await work.locator('.student-entry').count(),1);
                }
                assert.equal(await boardPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            }finally{await other.close();}
        }
        await page.goto(base+'/index.html');await page.locator('.main-nav a').first().waitFor();await page.evaluate(()=>document.fonts.ready);
        const homeFont=await page.locator('.main-nav a').first().evaluate(el=>getComputedStyle(el).fontFamily);
        await page.goto(base+'/tablica.html');await page.locator('#nav .main-nav a').first().waitFor();await page.evaluate(()=>document.fonts.ready);
        assert.equal(await page.locator('#nav .main-nav a').first().evaluate(el=>getComputedStyle(el).fontFamily),homeFont);
        await page.goto(base+'/admin.html');await page.locator('#student-toggle-'+pupil.id).waitFor();await page.locator('[data-admin-tab="teachers"]').click();
        page.once('dialog',dialog=>dialog.accept());await entry().locator(`[data-student-id="${pupil.id}"] [data-action="unassign"]`).click();
        await page.waitForFunction(({t,s})=>!document.querySelector(`.teacher-entry[data-teacher-id="${t}"] .teacher-student-row[data-student-id="${s}"]`),{t:teacher.id,s:pupil.id});
        const remaining=(await api('/api/admin/students/'+pupil.id)).student;assert.deepEqual(remaining.teacher_ids,[admin.user.id]);
        page.once('dialog',dialog=>dialog.accept());await entry().locator('[data-action="delete-teacher"]').click();await entry().waitFor({state:'detached'});
        assert.equal((await api('/api/boards/'+board.id)).board.owner_id,pupil.id);assert.deepEqual(errors,[]);
        console.log(JSON.stringify({teacherGrouping:true,bulkAssignment:true,credentialsCopied:true,independentRemoval:true,safeTeacherDeletion:true,all30DotsSavedAndVisible:true,fractionalZoomGrid:true,colorPopover:true,decimalCalculation:true,singleStudentWorkPreview:true,teacherPreview:true,studentCannotSeePreview:true,fullAndPartialLessonTitles:true,sameNavbarFont:true,responsive:true,errors},null,2));
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
