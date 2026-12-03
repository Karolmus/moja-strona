// Disposable localhost accounts only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200);return response.json();}
    async function api(account,path,data){const response=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const created=await api(admin,'/api/admin/teachers',{email:'clean-header-teacher-'+suffix,display_name:'Nauczyciel podglądu'}),teacher=await login(created.teacher.email,created.temporary_password),pupils=[];
    for(const name of ['Aleksandra Kowalska','Adam Sawicki','Anna Osyda','Błażej Liszewski','Gabrysia Szubert','Iwo Tomasiewicz','Julia Zielińska','Krzysztof Buczkowski','Kuba Zabielski','Ludmiła Bogacz','Tobiasz Orkowski','Tomek Walczak'])pupils.push(await api(teacher,'/api/admin/students',{email:'clean-header-student-'+pupils.length+'-'+suffix,display_name:name}));
    const boards=[];
    for(const title of ['Funkcja kwadratowa – równania i nierówności','Optymalizacja','Funkcja liniowa – kontynuacja','Potęgi i pierwiastki','Powtórka przed testem ćwiartkowym'])boards.push((await api(teacher,'/api/boards',{owner_id:pupils[0].student.id,title})).board);
    const student=await login(pupils[0].student.email,pupils[0].temporary_password);
    fs.writeFileSync('/private/tmp/ds-clean-header-preview.json',JSON.stringify({student,teacher,board:boards[0].id}));
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(account){const context=await browser.newContext({viewport:{width:1920,height:1080}});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');localStorage.setItem('dsBoardTheme','light');},{token:account.token,email:account.user.email});const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const active=async(page,id)=>{await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,id);await idle(page);};
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const page=await open(teacher);await page.goto(base+'/tablica.html?board='+boards[0].id);await active(page,boards[0].id);
        assert.equal(await page.locator('#boardTabs [data-board-tab]').count(),5);
        const editor=page.locator('.board-topic-editor input');
        await page.locator(`[data-board-tab="${boards[0].id}"] strong`).click();await editor.waitFor();
        assert.equal(await page.locator('#newBoardDialog').isVisible(),false);
        const inline=await editor.evaluate(el=>{const box=el.getBoundingClientRect(),card=el.closest('.board-tab-item').getBoundingClientRect();return box.left>=card.left&&box.right<=card.right&&box.top>=card.top&&box.bottom<=card.bottom;});assert.equal(inline,true);
        await editor.fill('Funkcja kwadratowa – nowy temat');await editor.press('Enter');await editor.waitFor({state:'hidden'});
        assert.equal((await api(teacher,`/api/boards/${boards[0].id}/info`)).board.title,'Funkcja kwadratowa – nowy temat');
        const delayed='**/api/boards/'+boards[1].id;
        await page.route(delayed,async route=>{await new Promise(resolve=>setTimeout(resolve,700));await route.continue();});
        await page.locator(`[data-board-tab="${boards[1].id}"]`).dblclick();await editor.waitFor();
        assert.equal(await editor.inputValue(),'Optymalizacja');
        await editor.fill('Optymalizacja – nowy temat');await page.getByRole('button',{name:'Zapisz temat',exact:true}).click();await editor.waitFor({state:'hidden'});await active(page,boards[1].id);await page.unroute(delayed);
        assert.equal((await api(teacher,`/api/boards/${boards[1].id}/info`)).board.title,'Optymalizacja – nowy temat');
        assert.equal((await api(teacher,`/api/boards/${boards[0].id}/info`)).board.title,'Funkcja kwadratowa – nowy temat');
        await page.locator(`[data-board-tab="${boards[1].id}"]`).press('F2');await editor.waitFor();await editor.fill('Anulowany temat');await editor.press('Escape');await editor.waitFor({state:'hidden'});
        assert.equal((await api(teacher,`/api/boards/${boards[1].id}/info`)).board.title,'Optymalizacja – nowy temat');
        await page.locator(`[data-board-tab="${boards[1].id}"] strong`).click();await editor.fill('Temat zapisany po wyjściu z pola');await page.locator('#boardStopwatchValue').click();await editor.waitFor({state:'hidden'});
        assert.equal((await api(teacher,`/api/boards/${boards[1].id}/info`)).board.title,'Temat zapisany po wyjściu z pola');
        const infoRoute='**/api/boards/'+boards[1].id+'/info';
        await page.route(infoRoute,route=>route.request().method()==='PATCH'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Błąd testowy zapisu tematu.'})}):route.continue());
        await page.locator(`[data-board-tab="${boards[1].id}"] strong`).click();await editor.fill('Niezapisany temat');await editor.press('Enter');await page.locator('#boardToast').filter({hasText:'Błąd testowy'}).waitFor();
        assert.equal(await editor.inputValue(),'Niezapisany temat');assert.equal(await editor.getAttribute('aria-invalid'),'true');await editor.press('Escape');await page.unroute(infoRoute);
        assert.equal((await api(teacher,`/api/boards/${boards[1].id}/info`)).board.title,'Temat zapisany po wyjściu z pola');
        for(const width of [320,390,768,1366,1920]){
            await page.setViewportSize({width,height:width<500?900:1080});await frame(page);
            const layout=await page.evaluate(()=>{const header=document.querySelector('.board-header').getBoundingClientRect(),students=document.querySelector('#studentList').getBoundingClientRect(),tabs=document.querySelector('#boardTabs').getBoundingClientRect(),left=document.querySelector(innerWidth<=650?'.board-header-navigation':'.board-header-left').getBoundingClientRect(),right=document.querySelector('.board-header-right').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,ordered:students.bottom<=tabs.top+1,workspaceFits:Math.abs(header.bottom-document.querySelector('#workspace').getBoundingClientRect().top)<1,overlap:left.right>right.left+.5&&left.y<right.bottom&&left.bottom>right.y,height:header.height};});
            assert.equal(layout.overflow,false,JSON.stringify({width,layout}));assert.equal(layout.overlap,false,JSON.stringify({width,layout}));assert.equal(layout.ordered,true);assert.equal(layout.workspaceFits,true);
            if(width>=1366)assert.ok(layout.height<=120,JSON.stringify(layout));
            if([390,1366,1920].includes(width))await page.screenshot({path:out+`/whiteboard-clean-header-${width}.png`,scale:'css'});
        }
        await page.setViewportSize({width:1920,height:1080});await frame(page);
        const styles=await page.locator('#newBoard').evaluate(el=>({background:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).borderWidth}));assert.deepEqual(styles,{background:'rgba(0, 0, 0, 0)',border:'0px'});
        await page.locator(`[data-board-tab="${boards[1].id}"] strong`).click();await editor.fill('Edycja tematu bezpośrednio w karcie');
        await page.screenshot({path:out+'/whiteboard-topic-inline-desktop.png',scale:'css'});
        await page.locator('#toggleTheme').click();await editor.waitFor({state:'hidden'});await page.locator(`[data-board-tab="${boards[1].id}"] strong`).click();
        await page.screenshot({path:out+'/whiteboard-topic-inline-dark.png',scale:'css'});await editor.press('Escape');await page.locator('#toggleTheme').click();
        await page.setViewportSize({width:390,height:900});await frame(page);await page.locator(`[data-board-tab="${boards[1].id}"] strong`).click();await editor.fill('Temat z telefonu');
        await page.screenshot({path:out+'/whiteboard-topic-inline-mobile.png',scale:'css'});await page.getByRole('button',{name:'Zapisz temat',exact:true}).click();await editor.waitFor({state:'hidden'});
        assert.equal((await api(teacher,`/api/boards/${boards[1].id}/info`)).board.title,'Temat z telefonu');
        await page.setViewportSize({width:1920,height:1080});await frame(page);
        const other=page.locator(`[data-student="${pupils[1].student.id}"]`);await other.hover();
        assert.equal(await page.locator(`[data-new-student-board="${pupils[1].student.id}"]`).evaluate(el=>getComputedStyle(el).opacity),'1');
        const s=await open(student);await s.goto(base+'/tablica.html?board='+boards[1].id);await active(s,boards[1].id);
        await s.locator(`[data-board-tab="${boards[1].id}"]`).dblclick();assert.equal(await s.locator('#newBoardDialog').isVisible(),false);
        assert.equal(await s.locator('.board-topic-editor').count(),0);
        assert.equal(await s.locator('#studentList').isVisible(),false);
        await s.screenshot({path:out+'/whiteboard-clean-header-student.png',scale:'css'});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({inlineRename:true,inactiveRenameDuringLoad:true,F2:true,cancel:true,blurSave:true,failedSavePreservesInput:true,dark:true,mobileSave:true,studentCannotRename:true,unframedButtons:true,responsive:true,teacherHeaderMax120:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
