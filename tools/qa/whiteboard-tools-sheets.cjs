// Disposable localhost accounts only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Anna Nowak',email:'tools-sheets-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Alicja Nowak',email:'tools-sheets-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Funkcje i wzory'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],metrics=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1,acceptDownloads:true});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html?board='+board.id);await idle(t);await t.locator('#geometryToolbar').waitFor();
        assert.equal(await t.locator('.quick-color:visible').count(),6);await t.locator('.quick-color[data-color="#dc2626"]').click();
        assert.equal(await t.locator('.quick-color[data-color="#dc2626"]').getAttribute('aria-pressed'),'true');assert.equal(await t.locator('#colorPalette').isVisible(),false);
        await t.locator('#colorToggle').click();await t.locator('#colorPalette [data-color="#0891b2"]').click();assert.equal(await t.locator('#currentColor').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(8, 145, 178)');
        assert.deepEqual(await t.locator('#drawingTools > button').evaluateAll(buttons=>buttons.map(button=>button.id)),['showSheets','insertCalculator','insertDocument']);
        await t.screenshot({path:path.join(out,'whiteboard-tools-top-1920.png'),scale:'css'});
        await t.locator('#geometryDock').click();await t.waitForFunction(()=>document.querySelector('#workspace').dataset.geometryDock==='side');await frame(t);
        const panel=await t.locator('#geometryToolbar').boundingBox();assert.ok(panel.x<=10&&panel.width<=180);await t.reload();await idle(t);await t.locator('#geometryToolbar').waitFor();
        assert.equal(await t.locator('#geometryDock').getAttribute('aria-pressed'),'true');
        for(const [kind,expression] of [['homographic','1/x'],['exponential','2^x'],['logarithmic','log(x,2)']]){
            const response=t.waitForResponse(r=>r.url().endsWith('/objects')&&r.request().method()==='POST'&&r.request().postDataJSON().object?.expression===expression);
            await t.locator(`[data-trig="${kind}"]`).click();const change=(await (await response).json()).change;await idle(t);
            assert.equal(change.object.stroke,2);assert.equal(change.object.functionName,'f');
            await t.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.findOne('.function-curve')?.getChildren().some(node=>node.getClassName()==='Line'&&node.points().length>=4),change.id);
            if(await t.locator('#graphEditor').isHidden())await t.locator('#editGraph').click();
            await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphExpression').inputValue(),expression);
            if(kind!=='homographic'){assert.equal(await t.locator('#graphMode').inputValue(),kind);assert.equal(await t.locator('#graphA').inputValue(),'2');}
            await t.locator('[data-cancel-editor="graph"]').click();
            await t.screenshot({path:path.join(out,`whiteboard-preset-${kind}.png`),scale:'css'});
        }
        await t.locator('#insertCalculator').click();const calc=t.locator('.shared-calculator');await calc.waitFor();assert.equal(await calc.locator('.calculator-heading').innerText(),'');
        assert.match(await calc.locator('.calculator-input').evaluate(el=>getComputedStyle(el).fontFamily),/Courier New/);
        await calc.locator('.calculator-input').fill('1,25+0,75');await calc.locator('.calculator-input').press('Enter');await calc.locator('.calculator-result').filter({hasText:'2'}).waitFor();await idle(t);
        const s=await open(student);await s.goto(base+'/tablica.html?board='+board.id);await s.locator('.shared-calculator .calculator-result').filter({hasText:'2'}).waitFor();
        assert.equal(await s.locator('#showSheets').isVisible(),false);assert.equal(await s.locator('#insertCalculator').isVisible(),true);
        await t.screenshot({path:path.join(out,'whiteboard-calculator-monospace.png'),scale:'css'});
        await t.locator('#showSheets').click();await t.locator('#sheetSource').selectOption('wzory_fizykochemiczne_EM2023.pdf');
        await t.locator('#sheetPageCount').filter({hasText:'/ 24'}).waitFor();await t.waitForFunction(()=>document.querySelector('#sheetCanvas').width>1000&&document.querySelector('#sheetMessage').textContent==='');
        await t.locator('#sheetPageNumber:not([disabled])').fill('4');await t.locator('#sheetPageNumber').dispatchEvent('change');await t.locator('#sheetPages [data-page="4"][data-ready="true"]').waitFor();
        await t.screenshot({path:path.join(out,'whiteboard-physchem-sheet.png'),scale:'css'});
        await t.locator('#sheetCrop').click();const canvas=await t.locator('#sheetPages [data-page="4"] canvas').boundingBox();await t.mouse.move(canvas.x+60,canvas.y+140);await t.mouse.down();await t.mouse.move(canvas.x+350,canvas.y+290,{steps:6});await t.mouse.up();
        try{const [uploaded]=await Promise.all([t.waitForResponse(r=>r.url().endsWith('/images')&&r.request().method()==='POST',{timeout:10000}),t.locator('#cutFormula:not(:disabled)').click()]);assert.equal(uploaded.status(),201);}catch(error){
            console.error(await t.evaluate(()=>({sheet:document.querySelector('#sheetMessage').textContent,toast:document.querySelector('#boardToast').textContent,pending:document.querySelector('#boardApp').dataset.pending})));
            await t.screenshot({path:path.join(out,'whiteboard-sheet-crop-error.png'),scale:'css'});throw error;
        }
        await t.locator('#sheetDialog').waitFor({state:'hidden'});await idle(t);await t.locator('#boardImages img').waitFor();
        for(const [width,height] of [[1920,1080],[1366,768],[1280,720],[1024,768],[900,900],[768,1024],[760,900],[650,900],[390,844],[320,800]]){
            await t.setViewportSize({width,height});await frame(t);const side=width>=761;
            const layout=await t.evaluate(()=>{
                const panel=document.querySelector('#geometryToolbar').getBoundingClientRect(),bar=document.querySelector('.board-toolbar').getBoundingClientRect();
                const controls=[...document.querySelectorAll('.board-toolbar button,.geometry-toolbar button:not(.graph-preset),.graph-presets')].map(button=>button.getBoundingClientRect()).filter(r=>r.width&&r.height);
                return {width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,outside:controls.some(r=>r.left<0||r.right>innerWidth+1),panelWidth:panel.width,panelX:panel.x,panelBottom:panel.bottom,toolbarBottom:bar.bottom};
            });metrics.push(layout);assert.equal(layout.overflow,false,JSON.stringify(layout));assert.equal(layout.outside,false,JSON.stringify(layout));
            if(side)assert.ok(layout.panelWidth<=180&&layout.panelX<=10,JSON.stringify(layout));
            else {assert.equal(await t.locator('#geometryDock').isVisible(),false);if(width<=650){await t.locator('#moreToolsToggle').click();assert.equal(await t.locator('.quick-color:visible').count(),6);await t.locator('#moreToolsToggle').click();}}
            if(width===1366||width===390)await t.screenshot({path:path.join(out,`whiteboard-tools-side-${width}.png`),scale:'css'});
        }
        await t.setViewportSize({width:1920,height:1080});await frame(t);await t.locator('#geometryDock').click();await frame(t);assert.equal(await t.locator('#geometryDock').getAttribute('aria-pressed'),'false');
        await t.reload();await idle(t);assert.equal(await t.locator('#geometryDock').getAttribute('aria-pressed'),'false');
        assert.deepEqual(errors,[]);console.log(JSON.stringify({quickColors:true,otherColors:true,sheetsBeforeCalculator:true,persistentSideDock:true,editableNewFunctions:true,renderedCurves:true,thinGraphs:true,sharedCalculator:true,noCalculatorTitle:true,numericFont:true,physchemPages:24,croppedFormulaInserted:true,studentToolsRemainScoped:true,responsive:true,metrics,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
