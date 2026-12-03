// Isolated localhost fixtures only; exercises the actual teacher/student UI.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{email:'annotations-'+suffix,display_name:'Nauczyciel podglądu'}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{email:'annotations-pupil-'+suffix,display_name:'Alicja Nowak'}),student=await login(pupil.student.email,pupil.temporary_password);
    await api(teacher,'/api/admin/students',{email:'annotations-pupil2-'+suffix,display_name:'Jan Kowalski'});
    const board=(await api(teacher,'/api/boards',{owner_id:student.user.id,title:'Oznaczenia figur i osi'})).board,route='/api/boards/'+board.id;
    const objects={rect:{type:'rect',x:3000,y:300,width:220,height:180},quad:{type:'diagram',shape:'trapezoid',x:3330,y:300,width:220,height:180},
        cube:{type:'diagram',shape:'cuboid',x:3700,y:300,width:280,height:200},circle:{type:'ellipse',x:3000,y:650,width:220,height:220},
        sector:{type:'diagram',shape:'sector',x:3300,y:620,width:280,height:280,sectorAngle:90,sectorStart:270,showAngle:true},
        axes:{type:'diagram',shape:'axes',x:3650,y:620,width:448,height:280,xStep:1,yStep:1}};
    const ids={};for(const [kind,value] of Object.entries(objects)){ids[kind]=crypto.randomUUID();await api(teacher,route+'/objects',{id:ids[kind],op_id:crypto.randomUUID(),expected_version:0,object:{...value,color:'#202631',stroke:2}});}
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor(),frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    async function open(account){const context=await browser.newContext({viewport:{width:1440,height:1100}});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');localStorage.setItem('dsBoardTheme','light');},{token:account.token,email:account.user.email});const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/tablica.html?board='+board.id);await idle(page);return page;}
    const value=async kind=>(await api(teacher,route)).changes.find(r=>r.id===ids[kind]).object;
    async function select(page,kind){
        await page.locator('[data-tool="select"]').click();
        const point=await page.evaluate(id=>{const stage=Konva.stages[0],root=stage.findOne('#'+id);let shape=root.find('Line')[0],at;
            if(shape){const p=shape.points();at={x:(p[0]+p[2])/2,y:(p[1]+p[3])/2};}
            else if((shape=root.find('Ellipse')[0]))at={x:shape.radiusX(),y:0};
            else{shape=root.find('Rect')[0];at={x:shape.width()/2,y:0};}
            const p=shape.getAbsoluteTransform().point(at),box=stage.container().getBoundingClientRect();return {x:box.x+p.x,y:box.y+p.y};},ids[kind]);
        await page.mouse.click(point.x,point.y);await frame(page);
    }
    try{
        const t=await open(teacher),s=await open(student);await t.locator('#fitBoard').click();await frame(t);
        for(const kind of ['rect','quad']){
            await select(t,kind);await t.locator('#solidSettings').waitFor();await t.locator('#solidDiagonal').check();await idle(t);await t.locator('#solidDiagonal2').check();await idle(t);
            assert.equal((await value(kind)).diagonal,true);assert.equal((await value(kind)).diagonal2,true);
        }
        await select(t,'circle');await t.locator('#solidRadius').check();await idle(t);assert.equal((await value('circle')).showRadius,true);
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('Text').some(n=>n.text()==='r'),ids.circle);
        await select(t,'cube');await t.locator('#solidDiagonal').check();await idle(t);await t.locator('#solidPerspective').check();await idle(t);assert.equal((await value('cube')).perspective,'left');
        await select(t,'axes');await t.locator('#axisXName').fill('t (s)');await t.locator('#axisXName').press('Tab');await idle(t);await t.locator('#axisYName').fill('v (m/s)');await t.locator('#axisYName').press('Tab');await idle(t);
        assert.equal((await value('axes')).xAxisLabel,'t (s)');assert.equal((await value('axes')).yAxisLabel,'v (m/s)');
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('Text').some(n=>n.text()==='v (m/s)'),ids.axes);
        await t.locator('[data-tool="hand"]').click();await frame(t);await t.screenshot({path:out+'/whiteboard-annotations-desktop.png',scale:'css'});
        for(const page of [t,s])for(const width of [320,390,768,1366]){
            await page.setViewportSize({width,height:900});await frame(page);
            const layout=await page.evaluate(()=>{const footer=document.querySelector('.board-brand').getBoundingClientRect(),workspace=document.querySelector('#workspace').getBoundingClientRect(),header=document.querySelector('.board-header').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,footerFits:footer.bottom<=innerHeight+1&&footer.top>=workspace.bottom-1,headerFits:Math.abs(header.bottom-workspace.top)<1,logoInHeader:!!document.querySelector('.board-header #backToAccount'),captionVisible:[...document.querySelectorAll('.board-panel-caption')].every(e=>getComputedStyle(e).display!=='none')};});
            assert.equal(layout.overflow,false,JSON.stringify({width,layout}));assert.equal(layout.footerFits,true);assert.equal(layout.headerFits,true);assert.equal(layout.logoInHeader,false);assert.equal(layout.captionVisible,page===t);
            if(page===t&&width===390)await page.screenshot({path:out+'/whiteboard-annotations-mobile.png',scale:'css'});
        }
        await t.setViewportSize({width:1440,height:1100});await t.locator('#toggleTheme').click();await frame(t);await t.screenshot({path:out+'/whiteboard-annotations-dark.png',scale:'css'});
        const download=t.waitForEvent('download');await t.locator('#exportPdf').click();await (await download).saveAs('/private/tmp/ds-annotations.pdf');assert.equal(fs.readFileSync('/private/tmp/ds-annotations.pdf').subarray(0,5).toString(),'%PDF-');
        await t.reload();await idle(t);assert.equal((await value('axes')).yAxisLabel,'v (m/s)');assert.equal((await value('rect')).diagonal2,true);assert.equal((await value('circle')).showRadius,true);
        await t.locator('#boardLibraryButton').click();await t.locator('#boardLibrary').waitFor();assert.equal(await t.locator('.board-brand').isVisible(),true);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,panels:true,footer:true,diagonals:true,circleRadius:true,perspective:true,axisNames:true,studentSync:true,pdf:true,reload:true,responsive:true,errors},null,2));
    }catch(error){for(const [i,c] of contexts.entries())await c.pages()[0].screenshot({path:out+`/whiteboard-annotations-debug-${i}.png`,scale:'css'});throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
