// Creates disposable localhost accounts and boards. Simulates lost requests, not production outages.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(r.ok);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test');
    const api=async(path,data)=>{const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;};
    const pupil=(await api('/api/admin/students',{email:'recovery-'+Date.now(),display_name:'Kopia i laser QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const student=await login(pupil.email),board=(await api('/api/boards',{title:'Kopia i laser',owner_id:pupil.id})).board,route='/api/boards/'+board.id,url=base+'/tablica.html?board='+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const context=async(account,mobile=false)=>{const c=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},hasTouch:mobile,deviceScaleFactor:2});contexts.push(c);await c.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),account.token);return c;};
    const open=async(c,address=url)=>{const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());await p.goto(address);await p.waitForFunction(()=>window.Konva?.stages[0]&&!document.querySelector('#boardApp').hidden);await p.locator('#boardHologram').waitFor({state:'hidden'});return p;};
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor(),frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const screen=(p,x,y)=>p.evaluate(({x,y})=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect();return{x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()};},{x,y});
    const drag=async(p,a,b)=>{await p.mouse.move(a.x,a.y);await p.mouse.down();await p.mouse.move(b.x,b.y,{steps:18});await p.mouse.up();await frame(p);};
    const rows=(p,user=teacher.user.id,boardId=board.id)=>p.evaluate(async({user,boardId})=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('ds-whiteboard-recovery',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{return await new Promise((resolve,reject)=>{const r=db.transaction('operations').objectStore('operations').index('scope').getAll(JSON.stringify([String(user),boardId]));r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}finally{db.close();}},{user,boardId});
    const waitRows=async(p,count)=>{const until=Date.now()+15000;while(Date.now()<until){if((await rows(p)).length===count)return;await p.waitForTimeout(50);}assert.equal((await rows(p)).length,count);};
    const saved=async()=>(await api(route)).changes.filter(c=>c.object);
    try{
        const tc=await context(teacher),sc=await context(student,true);let t=await open(tc),s=await open(sc);
        await t.locator('[data-tool="laser"]').click();await t.mouse.move(...Object.values(await screen(t,200,300)));await t.mouse.down();
        for(let i=0;i<5;i++){await t.mouse.move(...Object.values(await screen(t,220+i*32,320+i*12)),{steps:4});await t.waitForTimeout(70);}
        await s.locator('#boardLaser [data-laser]:not([data-laser="local"]) path').filter({hasNotText:'never'}).first().waitFor({state:'attached'});
        assert.equal((await saved()).length,0);assert.equal((await api(route)).board.revision,0);await t.mouse.up();
        await t.waitForFunction(()=>document.querySelector('#boardLaser').children.length===0);await s.waitForFunction(()=>document.querySelector('#boardLaser').children.length===0);
        await t.locator('#boardCanvas').focus();await t.keyboard.press('w');await t.route(base+route+'/objects',r=>r.abort('internetdisconnected'));
        await drag(t,await screen(t,200,250),await screen(t,350,285));await drag(t,await screen(t,220,330),await screen(t,360,370));await waitRows(t,2);
        assert.equal((await saved()).length,0);assert.equal((await rows(t)).every(row=>row.action.object.type==='pen'),true);
        const active=await open(tc);assert.equal(await active.locator('#backupRecovery').isVisible(),false);await active.close();
        const other=(await api('/api/boards',{title:'Inna tablica',owner_id:pupil.id})).board;
        const different=await open(tc,base+'/tablica.html?board='+other.id);assert.equal(await different.locator('#backupRecovery').isVisible(),false);await different.close();
        assert.equal(await s.locator('#backupRecovery').isVisible(),false);await t.close({runBeforeUnload:false});
        t=await open(tc);await t.locator('#backupRecovery').waitFor();assert.equal((await rows(t)).length,2);
        const restoredRequests=[];t.on('request',r=>{if(r.url()===base+route+'/objects')restoredRequests.push(r.postDataJSON());});
        await t.locator('#restoreBackup').click();await idle(t);await waitRows(t,0);const recoveredScene=await saved();
        assert.equal(recoveredScene.length,2,JSON.stringify({restoredRequests,recoveredScene,rows:await rows(t)}));
        await t.reload();await idle(t);assert.equal(await t.locator('#backupRecovery').isVisible(),false);assert.equal((await saved()).length,2);
        await t.route(base+route+'/move',r=>r.abort('internetdisconnected'));
        await t.locator('#boardCanvas').focus();await t.keyboard.press('Control+a');await t.waitForFunction(()=>Konva.stages[0].findOne('Transformer').nodes().length===2);
        await drag(t,await screen(t,260,300),await screen(t,288,328));await waitRows(t,1);
        const before=await saved();await api(route+'/move',{op_id:crypto.randomUUID(),dx:56,dy:0,items:before.map(c=>({id:c.id,expected_version:c.version}))});const external=await saved();
        await t.close({runBeforeUnload:false});t=await open(tc);await t.locator('#backupRecovery').waitFor();await t.locator('#restoreBackup').click();await idle(t);
        await t.locator('#backupMessage').filter({hasText:'Kopia jest zachowana'}).waitFor();assert.deepEqual(await saved(),external);assert.equal((await rows(t)).length,1);
        const download=t.waitForEvent('download');await t.locator('#downloadBackup').click();const copy=await download;assert.match(copy.suggestedFilename(),/kopia-tablicy-/);
        await t.locator('#discardBackup').click();await waitRows(t,0);assert.deepEqual(await saved(),external);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url,laserShared:true,laserExpires:true,laserDoesNotGrowBoard:true,recoveryAfterClosingTab:true,noDuplicateStrokes:true,otherAccountAndBoardIsolated:true,activeTabsNotStolen:true,conflictsPreserved:true,backupDownload:true,errors},null,2));
    }finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
