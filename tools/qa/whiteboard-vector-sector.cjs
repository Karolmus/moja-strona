// Only isolated localhost boards and accounts are used.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password='local-preview-password'){return fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})}).then(r=>r.json());}
async function main(){
    const admin=await login('board-preview@example.test'),tag=crypto.randomUUID().slice(0,8);
    async function api(route,body,session=teacher){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
    const tutor=await api('/api/admin/teachers',{display_name:'Nauczyciel figur QA',email:'figury-'+tag},admin),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api('/api/admin/students',{display_name:'Uczeń figur QA',email:'figury-uczen-'+tag}),student=await login(pupil.student.email,pupil.temporary_password);assert.ok(teacher.token&&student.token);
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Wektory, ostrosłup i wycinek koła'})).board,route='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor(),frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    async function open(session){const context=await browser.newContext({viewport:{width:1440,height:1100}});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','true');localStorage.setItem('dsBoardTheme','light');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/tablica.html?board='+board.id);await idle(page);return page;}
    const values=async()=>(await api(route)).changes.filter(r=>r.object);
    async function draw(page,tool,a,b){
        if(!await page.locator('#geometryToolbar').isVisible())await page.locator('#toggleGeometry').click();
        await page.locator(`[data-tool="${tool}"]`).click();const rect=await page.locator('#boardCanvas').boundingBox();
        await page.mouse.move(rect.x+a[0],rect.y+a[1]);await page.mouse.down();await page.mouse.move(rect.x+b[0],rect.y+b[1],{steps:16});await page.mouse.up();await idle(page);
    }
    try{
        const t=await open(teacher),s=await open(student);
        await draw(t,'vector',[300,380],[600,460]);await t.locator('#vectorFields').waitFor();
        await t.locator('#vectorName').fill('u_1');await t.locator('#vectorX').fill('3/2');await t.locator('#vectorY').fill('-2');await t.locator('#shapeSettings button[type="submit"]').click();await idle(t);
        const vector=(await values()).find(r=>r.object.vectorName==='u_1');assert.ok(vector);assert.deepEqual(vector.object.vectorCoordinates,['3/2','-2']);
        await t.waitForFunction(()=>Konva.stages[0].findOne('.vector-label')?.getAttr('themeTex').includes('frac{3}{2}'));
        await s.waitForFunction(()=>Konva.stages[0].findOne('.vector-label')?.getAttr('themeTex').includes('vec{u}'));
        await t.screenshot({path:out+'/whiteboard-vector-label.png',scale:'css'});
        await t.locator('#vectorX').fill('');await t.locator('#vectorY').fill('');await t.locator('#shapeSettings button[type="submit"]').click();await idle(t);assert.equal((await values()).find(r=>r.id===vector.id).object.vectorCoordinates,undefined);
        await t.locator('#undoBoard').click();await idle(t);assert.deepEqual((await values()).find(r=>r.id===vector.id).object.vectorCoordinates,['3/2','-2']);
        for(const tool of ['pen','hand','select']){
            const count=(await values()).length;await t.locator(`[data-tool="${tool}"]`).click();await frame(t);
            const point=await t.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),points=node.find('Arrow')[0].points(),p=node.getAbsoluteTransform().point({x:(points[0]+points[2])/2,y:(points[1]+points[3])/2}),r=stage.container().getBoundingClientRect();return{x:r.x+p.x,y:r.y+p.y};},vector.id);
            await t.mouse.dblclick(point.x,point.y);await t.locator('#vectorFields').waitFor();assert.equal(await t.locator('#vectorName').evaluate(e=>e===document.activeElement),true);await idle(t);assert.equal((await values()).length,count);
        }
        await draw(t,'diagram:pyramid',[750,350],[1030,660]);const pyramid=(await values()).find(r=>r.object.shape==='pyramid');assert.ok(pyramid);
        const edges=await t.evaluate(id=>Konva.stages[0].findOne('#'+id).find('Line').map(n=>({points:n.points(),dash:n.dash()})),pyramid.id);assert.equal(edges.filter(e=>e.dash.length).length,2);
        await draw(t,'diagram:sector',[400,650],[580,650]);await t.locator('#sectorFields').waitFor();await t.locator('#sectorAngle').fill('120');await t.locator('#sectorShowAngle').check();await idle(t);
        let sector=(await values()).find(r=>r.object.shape==='sector');assert.equal(sector.object.sectorAngle,120);assert.equal(sector.object.showAngle,true);
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('Text').some(n=>n.text()==='120°'),sector.id);
        await t.locator('#sectorShowAngle').uncheck();await idle(t);assert.equal((await values()).find(r=>r.id===sector.id).object.showAngle,false);
        await t.locator('#sectorAngle').fill('270');await t.locator('#shapeSettings button[type="submit"]').click();await idle(t);assert.equal((await values()).find(r=>r.id===sector.id).object.sectorAngle,270);
        await t.locator('#sectorShowAngle').check();await idle(t);await t.screenshot({path:out+'/whiteboard-sector-pyramid.png',scale:'css'});
        await t.locator('#toggleTheme').click();await t.screenshot({path:out+'/whiteboard-sector-pyramid-dark.png',scale:'css'});
        const downloadPromise=t.waitForEvent('download');await t.locator('#exportPdf').click();const download=await downloadPromise;await download.saveAs('/private/tmp/ds-vector-sector.pdf');assert.equal(fs.readFileSync('/private/tmp/ds-vector-sector.pdf').subarray(0,5).toString(),'%PDF-');
        await t.reload();await idle(t);await t.waitForFunction(()=>Konva.stages[0].findOne('.vector-label'));
        assert.equal((await values()).find(r=>r.object.shape==='sector').object.sectorAngle,270);
        await t.setViewportSize({width:390,height:844});if(await t.locator('#geometryToolbar').isVisible())await t.locator('#toggleGeometry').click();await t.locator('#fitBoard').click();await frame(t);
        await t.locator('#moreToolsToggle').click();await t.locator('[data-tool="select"]').click();await t.locator('#moreToolsToggle').click();
        assert.equal(await t.locator('[data-tool="select"]').getAttribute('aria-pressed'),'true');await frame(t);
        const point=await t.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),line=node.find('Line')[0],p=line.points(),at=node.getAbsoluteTransform().point({x:(p[0]+p[2])/2,y:(p[1]+p[3])/2}),r=stage.container().getBoundingClientRect();return{x:r.x+at.x,y:r.y+at.y};},sector.id);
        await t.mouse.click(point.x,point.y);await t.locator('#shapeSettings').waitFor();const panel=await t.locator('#shapeSettings').boundingBox();assert.ok(panel.x>=0&&panel.x+panel.width<=390&&panel.y+panel.height<=844);
        await t.screenshot({path:out+'/whiteboard-sector-mobile.png',scale:'css'});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,vectorName:true,optionalCoordinates:true,undo:true,pyramid:true,sectorAngle:true,studentSync:true,pdf:true,reload:true,mobile:true,errors},null,2));
    }catch(error){for(const [i,context] of contexts.entries()){const page=context.pages()[0];if(page){console.error(await page.evaluate(()=>({gate:document.querySelector('#accessGate').textContent,toast:document.querySelector('#boardToast').textContent,error:document.querySelector('#shapeSettingsError').textContent})));await page.screenshot({path:out+'/whiteboard-vector-sector-debug-'+i+'.png',scale:'css'});}}throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
