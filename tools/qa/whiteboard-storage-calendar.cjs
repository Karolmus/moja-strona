// Only disposable localhost accounts. Uploaded image originals are never removed automatically.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(5).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Nauczyciel kalendarza',email:'calendar-storage-'+suffix});
    const teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const created=await api(teacher,'/api/admin/students',{display_name:'Alicja Nowak',email:'calendar-size-pupil-'+suffix}),student=await login(created.student.email,created.temporary_password);
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const page=await open(teacher);await page.goto(base+'/tablica.html');
        const tile=page.locator('.board-calendar-day[data-today="true"] .board-calendar-create');await tile.waitFor();
        assert.equal(await page.locator('.board-calendar-create').count(),1);assert.equal(await page.locator('#newLibraryBoard').count(),0);
        for(const width of [320,390,768,1440]){
            await page.setViewportSize({width,height:1000});await frame(page);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            assert.equal(await tile.isVisible(),true);const position=await tile.evaluate(button=>({button:button.getBoundingClientRect().top,date:button.closest('[data-date]').querySelector('time').getBoundingClientRect().bottom}));assert.ok(position.button>=position.date);
            if(width===390||width===1440)await page.screenshot({path:path.join(out,`calendar-create-tile-${width}.png`),scale:'css'});
        }
        await page.setViewportSize({width:1440,height:1000});await tile.click();await page.locator('#chooseBoardStudent').waitFor();
        assert.equal(await page.locator('#newBoardDialog').isVisible(),false);assert.equal(new URL(page.url()).searchParams.get('new'),'1');
        await page.locator(`[data-student="${created.student.id}"]`).click();await page.waitForFunction(()=>new URL(location.href).searchParams.has('board'));await idle(page);
        const id=new URL(page.url()).searchParams.get('board'),route='/api/boards/'+id;assert.ok(id);
        const asset=await fetch(base+'/img/discord_avatar.png');assert.equal(asset.status,200);assert.match(asset.headers.get('Content-Type'),/^image\/png/);
        const bytes=Buffer.from(await asset.arrayBuffer()),original=fs.readFileSync('img/discord_avatar.png');assert.deepEqual(bytes,original);
        const upload=await fetch(base+route+'/images',{method:'POST',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'image/png'},body:bytes});assert.equal(upload.status,201);const image=await upload.json();
        const change=(await api(teacher,route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'image',imageId:image.image_id,x:280,y:280,width:300,height:300}})).change;
        await page.waitForFunction(id=>!!Konva.stages[0]?.findOne('#'+id),change.id);await page.locator('#boardImages img').waitFor();
        const before=(await api(teacher,route)).board;assert.equal(before.image_bytes,bytes.length);
        await page.locator('[data-tool="select"]').click();await page.locator('#boardCanvas').focus();await page.keyboard.press('Meta+A');await page.locator('#deleteObject:not(:disabled)').click();await idle(page);
        const after=(await api(teacher,route)).board;assert.equal(after.image_bytes,0);assert.equal(after.retained_image_bytes,bytes.length);assert.ok(after.total_bytes<before.total_bytes);
        assert.equal(after.stored_total_bytes,after.storage_bytes+bytes.length);
        const preserved=await fetch(base+route+'/images/'+image.image_id,{headers:{Authorization:'Bearer '+teacher.token}});assert.equal(preserved.status,200);assert.deepEqual(Buffer.from(await preserved.arrayBuffer()),bytes);
        const a=await open(admin),summaryRequests=[];a.on('request',r=>{if(new URL(r.url()).pathname==='/api/admin/boards/storage')summaryRequests.push(new URL(r.url()).search);});
        await a.goto(base+'/admin.html');await a.locator('#boardStorageSummary').waitFor();await a.waitForFunction(()=>document.querySelector('#boardStorageSummaryStored').textContent!=='...');
        assert.ok(summaryRequests.includes('?summary=1'));assert.equal(summaryRequests.some(query=>query.startsWith('?page=')),false);
        const overview=(await api(admin,'/api/admin/boards/storage?summary=1')).overview;
        const rendered=await a.locator('#boardStorageSummary').evaluate(el=>({text:el.textContent,active:document.querySelector('#boardStorageSummaryActive').textContent,stored:document.querySelector('#boardStorageSummaryStored').textContent}));
        assert.equal(rendered.active,await a.evaluate(value=>DSBoardStorage.formatBytes(value),overview.total_bytes));assert.equal(rendered.stored,await a.evaluate(value=>DSBoardStorage.formatBytes(value),overview.stored_total_bytes));
        for(const width of [320,390,768,1440]){
            await a.setViewportSize({width,height:1000});await frame(a);assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390||width===1440)await a.screenshot({path:path.join(out,`admin-top-board-storage-${width}.png`),scale:'css'});
        }
        await a.locator('#boardStorageSummary').click();await a.locator(`#boardStorageRows a[href="tablica.html?board=${id}"]`).waitFor();
        await page.bringToFront();await page.locator('#undoBoard:not(:disabled)').click();await idle(page);assert.equal((await api(teacher,route)).board.image_bytes,bytes.length);
        await page.locator('#redoBoard:not(:disabled)').click();await idle(page);assert.equal((await api(teacher,route)).board.image_bytes,0);
        const refreshed=a.waitForResponse(r=>r.url().includes('/api/admin/boards/storage?summary=1'));await a.bringToFront();await a.evaluate(()=>window.dispatchEvent(new Event('focus')));await refreshed;assert.equal(await a.locator('#boardStorageSummary').isVisible(),true);
        const s=await open(student);await s.goto(base+'/tablica.html');await s.locator('#boardLibrary').waitFor();assert.equal(await s.locator('.board-calendar-create').count(),0);
        await s.goto(base+'/admin.html');await s.waitForURL(url=>['/login.html','/zadania.html'].includes(url.pathname));
        assert.deepEqual(errors,[]);console.log(JSON.stringify({avatarBytesPreserved:true,createTileUnderToday:true,mobileAndDesktop:true,adminTotalsLoadIndependently:true,deletedImageReducesActiveSize:true,retainedStorageIsExplicit:true,undoAndRedoPreserveOriginal:true,studentCannotCreateBoards:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
