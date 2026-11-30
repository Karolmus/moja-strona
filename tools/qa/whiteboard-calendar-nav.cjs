// Isolated localhost users only; the guest uses the student's real capability flow without login.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const result=await r.json();assert.ok(r.ok,JSON.stringify(result));return result;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const created=await api(admin,'/api/admin/teachers',{email:'calendar-nav-'+suffix,display_name:'Karol Musioł'}),teacher=await login(created.teacher.email,created.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{email:'calendar-nav-pupil-'+suffix,display_name:'Alicja Nowak'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Funkcja kwadratowa'})).board;
    const link=(await api(teacher,`/api/boards/students/${pupil.student.id}/access-link`,{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],results=[];
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        for(const [role,account] of [['admin',admin],['teacher',teacher],['student',student],['guest',null]]){
            const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2});contexts.push(context);
            if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
            const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));let menuLoads=0;
            page.on('request',request=>{if(new URL(request.url()).pathname==='/nav.html')menuLoads++;});
            await page.goto(base+'/tablica.html'+(account?'':'#access='+link));
            await page.waitForFunction(role=>document.querySelector('.main-nav')?.dataset.authRole===role,role);await page.locator('#nav').waitFor();
            await page.locator(`#boardLibraryList [data-board="${board.id}"]`).waitFor();
            assert.equal(await page.locator('.board-header').isVisible(),false);
            const labels=await page.locator('.main-nav a:visible').allTextContents();
            if(role==='teacher')assert.deepEqual(labels.map(label=>label.trim()),['Strona główna','Zadania','Tablica','Mój panel']);
            if(role==='student')assert.equal(await page.locator('[data-auth-panel]').innerText(),'Konto');
            if(role==='guest'){assert.equal(await page.locator('[data-auth-login]').isVisible(),true);assert.equal(await page.evaluate(()=>getAuthToken()),null);}
            for(const width of [320,390,768,1440]){
                await page.setViewportSize({width,height:1000});await frame(page);
                const layout=await page.evaluate(()=>{const nav=document.querySelector('#nav').getBoundingClientRect(),calendar=document.querySelector('#boardLibrary').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,navTop:nav.top,joined:Math.abs(calendar.top-nav.bottom)<1,fits:Math.abs(calendar.bottom-innerHeight)<1};});
                assert.deepEqual(layout,{overflow:false,navTop:0,joined:true,fits:true},JSON.stringify({role,width,layout}));
                if(width===390||width===1440)await page.screenshot({path:out+`/whiteboard-calendar-nav-${role}-${width}.png`,scale:'css'});
            }
            await page.locator(`#boardLibraryList [data-board="${board.id}"]`).click();await page.locator('#workspace').waitFor();await frame(page);
            assert.equal(await page.locator('#nav').isVisible(),false);assert.equal(await page.locator('.board-header').isVisible(),true);
            const workspace=await page.locator('#workspace').boundingBox(),header=await page.locator('.board-header').boundingBox();assert.ok(Math.abs(workspace.y-header.height)<1);
            assert.equal(menuLoads,1);await page.reload();await page.locator('#workspace').waitFor();assert.equal(await page.locator('#nav').isVisible(),false);assert.equal(menuLoads,1);
            await page.locator('#boardLibraryButton').click();await page.locator('#nav').waitFor();await page.locator('#boardLibrary').waitFor();assert.equal(menuLoads,2);
            if(role==='teacher'){await page.locator('[data-auth-logout]').click();await page.waitForURL('**/login.html');assert.equal(await page.evaluate(()=>getAuthToken()),null);}
            results.push({role,sharedNavbar:true,calendarOnly:true,responsive:true,directBoardDoesNotLoadMenu:true});
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({results,teacherLogout:true,guestWithoutLogin:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
