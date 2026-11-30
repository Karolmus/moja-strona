// Disposable local teacher only; never logs credentials or touches the live service.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})});
    assert.equal(login.status,200);const admin=await login.json(),name='Katarzyna Żółć-Kowalska';
    const created=await fetch(base+'/api/admin/teachers',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+admin.token},body:JSON.stringify({display_name:name,email:'nav-teacher-'+crypto.randomBytes(4).toString('hex')})});
    assert.equal(created.status,201);const teacher=await created.json();
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[];
    await context.addInitScript(email=>localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes'),teacher.teacher.email);
    const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
    try{
        await page.goto(base+'/login.html');await page.locator('#email').fill(teacher.teacher.email);await page.locator('#password').fill(teacher.temporary_password);
        await page.locator('#loginForm [type="submit"]').click();await page.waitForURL('**/admin.html');
        const label=page.locator('.main-nav [data-auth-user]'),logout=page.locator('.main-nav [data-auth-logout]');
        await label.filter({hasText:name}).waitFor();await logout.waitFor();
        for(const width of [320,390,768,1440]){
            await page.setViewportSize({width,height:1000});assert.equal(await label.isVisible(),true);assert.equal(await logout.isVisible(),true);
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            const boxes=await page.locator('.main-nav > :not([hidden])').evaluateAll(items=>items.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}));
            for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
                const a=boxes[i],b=boxes[j];assert.equal(a.x<b.x+b.width-.5&&a.x+a.width>b.x+.5&&a.y<b.y+b.height-.5&&a.y+a.height>b.y+.5,false,'navigation overlaps');
            }
            assert.deepEqual(await page.locator('.main-nav a:visible').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),['index.html','zadania.html','tablica.html','admin.html']);
            if(width===390)await page.screenshot({path:'/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf/teacher-session-mobile-20261129.png',scale:'css'});
        }
        for(const route of ['/index.html','/zadania.html?category=kurs']){
            await page.goto(base+route);await label.filter({hasText:name}).waitFor();await logout.waitFor();
        }
        const token=await page.evaluate(()=>window.getAuthToken()),request=page.waitForResponse(r=>r.url().endsWith('/api/auth/logout')&&r.request().method()==='POST');
        await logout.click();assert.equal((await request).status(),200);await page.waitForURL('**/login.html');
        assert.equal(await page.evaluate(()=>window.getAuthToken()),null);
        await page.locator('.main-nav [data-auth-login]').waitFor();assert.equal(await logout.isVisible(),false);
        const session=await fetch(base+'/api/auth/me',{headers:{Authorization:'Bearer '+token}});assert.equal((await session.json()).authenticated,false);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({teacherIdentity:true,logoutVisible:true,fourMainLinksPreserved:true,mobileAndDesktop:true,noOverlap:true,homeAndTasks:true,logoutRevokesSession:true,errors},null,2));
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
