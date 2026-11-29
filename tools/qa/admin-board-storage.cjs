// Uses disposable localhost data only. Never reads production accounts or board content.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){
    const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});
    assert.equal(response.status,200);return response.json();
}
async function main(){
    const admin=await login('board-preview@example.test'),teacher=await login('board-teacher@example.test');
    async function api(route,data){
        const response=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+admin.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
        const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;
    }
    const suffix=crypto.randomBytes(3).toString('hex');
    const student=(await api('/api/admin/students',{email:'storage-'+Date.now(),display_name:'Uczeń testowy raportu '+suffix,password:'local-preview-password',level:'matura_podstawowa'})).student;
    const subjects=['Funkcja liniowa','Funkcja kwadratowa - postać kanoniczna, miejsca zerowe i wierzchołek paraboli'];
    const boards=[];
    for(const title of subjects){
        const board=(await api('/api/admin/boards',{title,owner_id:student.id})).board;boards.push(board);
        await api('/api/boards/'+board.id+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'pen',x:20,y:30,color:'#202631',stroke:3,points:[0,0,30,20,50,40]}});
        const response=await fetch(base+'/api/boards/'+board.id+'/images',{method:'POST',headers:{Authorization:'Bearer '+admin.token,'Content-Type':'image/png'},body:fs.readFileSync('img/logo3.png')});
        assert.equal(response.status,201);
    }
    const expected=await api('/api/admin/boards/storage');
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));return page;
    }
    try{
        const page=await open(admin),requests=[];page.on('request',request=>requests.push(new URL(request.url()).pathname));
        await page.goto(base+'/admin.html');await page.waitForFunction(()=>adminSessionVerified);
        assert.equal(requests.filter(route=>route==='/api/admin/boards/storage').length,0);
        const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/boards/storage');
        await page.locator('[data-admin-tab="boards"]').click();assert.equal((await response).status(),200);
        await page.waitForFunction(()=>document.querySelector('#boardStorageCount').textContent!=='-');
        const total=await page.evaluate(bytes=>DSBoardStorage.formatBytes(bytes),expected.overview.total_bytes);
        assert.equal(await page.locator('#boardStorageTotal').innerText(),total);
        assert.equal(await page.locator('#boardStorageCount').innerText(),new Intl.NumberFormat('pl-PL').format(expected.overview.board_count));
        const row=page.locator('#boardStorageRows tr').filter({hasText:subjects[1]}).filter({hasText:student.display_name});assert.equal(await row.count(),1);
        assert.match(await row.innerText(),/Uczeń testowy raportu/);assert.match(await row.locator('time').innerText(),/\w+.*\d{2}\.\d{2}\.\d{4}/);
        for(const width of [320,390,768,1440]){
            await page.setViewportSize({width,height:900});
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            const layout=await page.locator('#boardsTab').evaluate(panel=>({overflow:document.documentElement.scrollWidth>innerWidth,
                outside:[...panel.querySelectorAll('td,strong,button')].flatMap(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.x<0||r.right>innerWidth+1)?[{tag:el.tagName,id:el.id,text:el.textContent.slice(0,60),x:r.x,right:r.right}]:[];}).slice(0,6)}));
            if(layout.overflow||layout.outside.length)await page.screenshot({path:'/private/tmp/ds-admin-storage-overflow.png'});
            assert.deepEqual(layout,{overflow:false,outside:[]},JSON.stringify({width,layout}));
            if(width===390||width===1440)await page.screenshot({path:path.join(out,`admin-board-storage-${width}-20261129.png`),scale:'css'});
        }
        if(expected.page_count>1){
            await page.locator('#boardStorageNext').click();await page.waitForFunction(()=>document.querySelector('#boardStoragePage').textContent.startsWith('2 /'));
            await page.locator('#boardStoragePrev').click();await page.waitForFunction(()=>document.querySelector('#boardStoragePage').textContent.startsWith('1 /'));
        }
        await page.route('**/api/admin/boards/storage?*',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Próba braku połączenia'})}));
        await page.locator('#refreshBoardStorage').click();await page.locator('#boardStorageStatus').filter({hasText:'Próba braku połączenia'}).waitFor();
        await page.unroute('**/api/admin/boards/storage?*');await page.locator('#refreshBoardStorage').click();
        await page.waitForFunction(()=>document.querySelector('#boardStorageStatus').textContent===''&&!document.querySelector('#refreshBoardStorage').disabled);
        const tutor=await open(teacher),tutorRequests=[];tutor.on('request',r=>tutorRequests.push(new URL(r.url()).pathname));
        await tutor.goto(base+'/admin.html');await tutor.waitForFunction(()=>adminSessionVerified&&!isPanelAdmin);
        assert.equal(await tutor.locator('[data-admin-tab="boards"]').isVisible(),false);assert.equal(tutorRequests.includes('/api/admin/boards/storage'),false);
        const denied=await fetch(base+'/api/admin/boards/storage',{headers:{Authorization:'Bearer '+teacher.token}});assert.equal(denied.status,403);
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({lazyLoad:true,adminOnly:true,accurateTotals:true,dates:true,perBoardBreakdown:true,pagination:true,retry:true,responsive:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
