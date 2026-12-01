// Disposable localhost accounts only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Anna Nowak',email:'graph-bases-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Alicja Nowak',email:'graph-bases-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Podstawy funkcji'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],metrics=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const saved=(page,expression)=>page.waitForResponse(r=>r.url().endsWith('/objects')&&r.request().method()==='POST'&&r.request().postDataJSON().object?.expression===expression);
    try{
        const t=await open(teacher),s=await open(student);await t.goto(base+'/tablica.html?board='+board.id);await idle(t);await t.locator('#geometryToolbar').waitFor();await s.goto(base+'/tablica.html?board='+board.id);await idle(s);
        assert.equal(await s.locator('.graph-preset:visible').count(),0);
        let logarithmicId;
        for(const [kind,input,expression] of [['exponential','1/2','(1/2)^x'],['logarithmic','3','log(x,3)']]){
            await t.locator(`[data-trig="${kind}"]`).click();await t.locator('#graphEditor').waitFor();await idle(t);
            assert.equal(await t.locator('#graphMode').inputValue(),kind);assert.equal(await t.locator('#graphA').inputValue(),'2');assert.equal(await t.locator('#graphA').getAttribute('aria-label'),'Podstawa a');
            assert.equal(await t.locator('#graphB').isVisible(),false);assert.equal(await t.locator('#graphC').isVisible(),false);
            const rect=await t.locator('#graphEditor').boundingBox();assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=1920&&rect.y+rect.height<=1080);
            for(const bad of ['0','1','-2']){await t.locator('#graphA').fill(bad);await t.locator('#submitGraph').click();await t.locator('#graphError').filter({hasText:'Podstawa a musi być dodatnia i różna od 1.'}).waitFor();}
            await t.locator('#graphA').fill(input);const posted=saved(t,expression);await t.locator('#submitGraph').click();const change=(await (await posted).json()).change;await idle(t);await t.locator('#graphEditor').waitFor({state:'hidden'});
            if(kind==='logarithmic')logarithmicId=change.id;
            for(const page of [t,s])await page.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.findOne('.function-curve')?.findOne('.graph-formula'),change.id);
            await t.locator('#editGraph').click();await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),kind);assert.equal(await t.locator('#graphA').inputValue(),input);
            if(kind==='logarithmic'){await t.locator('#graphPreview svg').waitFor();await t.screenshot({path:path.join(out,'whiteboard-log-base-editor.png'),scale:'css'});}
            await t.locator('#graphMode').selectOption('custom');assert.equal(await t.locator('#graphExpression').inputValue(),expression);await t.locator('[data-cancel-editor="graph"]').click();
        }
        await t.reload();await idle(t);await t.locator('#geometryToolbar').waitFor();
        await t.locator('#fitBoard').click();await frame(t);await t.locator('[data-tool="select"]').click();
        const point=await t.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),p=node.getAbsoluteTransform().point({x:80,y:100}),box=stage.container().getBoundingClientRect();return {x:p.x+box.x,y:p.y+box.y};},logarithmicId);
        await t.mouse.click(point.x,point.y);await t.locator('#editGraph').click();await t.locator('#graphEditor').waitFor();
        assert.equal(await t.locator('#graphMode').inputValue(),'logarithmic');assert.equal(await t.locator('#graphA').inputValue(),'3');await t.locator('[data-cancel-editor="graph"]').click();
        for(const mode of ['linear','quadratic']){
            await t.locator(`[data-polynomial="${mode}"]`).click();await idle(t);await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),mode);
            assert.equal(await t.locator('#graphB').isVisible(),true);assert.equal(await t.locator('#graphC').isVisible(),mode==='quadratic');await t.locator('[data-cancel-editor="graph"]').click();
        }
        for(const dock of ['top','side']){
            if(await t.locator('#geometryToolbar').isHidden())await t.locator('#toggleGeometry').click();
            if(dock==='side')await t.locator('#geometryDock').click();
            for(const [width,height] of [[1920,1080],[1366,768],[1280,720],[1024,768],[900,900],[768,1024],[760,900],[650,900],[390,844],[320,800]]){
                await t.setViewportSize({width,height});await frame(t);
                if(width<=650&&await t.locator('#geometryToolbar').isHidden())await t.locator('#toggleGeometry').click();
                const layout=await t.evaluate(()=>{
                    const panel=document.querySelector('#geometryToolbar').getBoundingClientRect(),cards=[...document.querySelectorAll('.graph-preset')].map(el=>el.getBoundingClientRect()),strip=document.querySelector('.graph-presets');
                    const swatches=[...document.querySelectorAll('.quick-color')].map(el=>({r:el.getBoundingClientRect(),fill:getComputedStyle(el,'::before')})).filter(({r})=>r.width);
                    return {width:innerWidth,dock:document.querySelector('#workspace').dataset.geometryDock,panel:{x:panel.x,right:panel.right,bottom:panel.bottom,height:panel.height},overflow:document.documentElement.scrollWidth>innerWidth,
                        graphCount:cards.length,rows:new Set(cards.map(r=>Math.round(r.y))).size,scrollable:strip.scrollWidth>strip.clientWidth,
                        squares:swatches.every(({r,fill})=>r.width===r.height&&parseFloat(fill.borderRadius)>0),minColor:Math.min(...swatches.map(({r})=>r.height))};
                });metrics.push(layout);assert.equal(layout.overflow,false,JSON.stringify(layout));assert.equal(layout.graphCount,8);assert.equal(layout.rows,dock==='side'&&width>=761?8:1,JSON.stringify(layout));assert.equal(layout.squares,true);assert.ok(layout.panel.x>=0&&layout.panel.right<=width+1,JSON.stringify(layout));
                if(width>=1366&&dock==='top')assert.ok(layout.panel.height<=60,JSON.stringify(layout));
                await t.locator('[data-trig="logarithmic"]').scrollIntoViewIfNeeded();
                assert.equal(await t.locator('[data-trig="logarithmic"]').isVisible(),true);
                if([1366,390].includes(width))await t.screenshot({path:path.join(out,`whiteboard-graph-row-${dock}-${width}.png`),scale:'css'});
                if(width<=650){
                    await t.locator('#moreToolsToggle').click();assert.equal(await t.locator('.quick-color:visible').count(),6);
                    await t.locator('.quick-color[data-color="#dc2626"]').click();assert.equal(await t.locator('.quick-color[data-color="#dc2626"]').getAttribute('aria-pressed'),'true');
                    const box=await t.locator('.quick-color').first().boundingBox();assert.equal(box.width,44);assert.equal(box.height,44);
                    await t.locator('#moreToolsToggle').click();
                    if(await t.locator('#geometryToolbar').isHidden())await t.locator('#toggleGeometry').click();
                }
            }
            await t.setViewportSize({width:1920,height:1080});await frame(t);
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({editableBases:true,invalidBasesRejected:true,formulasRenderedForBothUsers:true,polynomialsUnchanged:true,singleRow:true,squareColors:true,metrics,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
