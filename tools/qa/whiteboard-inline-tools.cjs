// Functional checks only use the isolated local preview and fake accounts.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token);
    const headers={Authorization:'Bearer '+login.token,'Content-Type':'application/json'};
    const api=async(route,body)=>{const response=await fetch(base+route,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;};
    const pupil=(await api('/api/boards/students')).students.find(student=>student.display_name==='Uczeń próbny MP');assert.ok(pupil);
    const board=(await api('/api/boards',{title:'Wykresy, bryły i edycja na tablicy',owner_id:pupil.id})).board,route='/api/boards/'+board.id;
    const saved=async()=> (await api(route)).changes.filter(change=>!change.deleted);
    const move=async(change,x,y)=>api(route+'/objects',{id:change.id,op_id:crypto.randomUUID(),expected_version:change.version,object:{...change.object,x,y}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2}),errors=[];
    try{
        await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),login.token);
        const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);
        const idle=()=>page.waitForFunction(()=>document.querySelector('#boardApp').dataset.pending==='false');
        const openObject=async change=>{
            await page.locator('#boardCanvas').focus();await page.keyboard.press('v');
            const visible=await page.evaluate(id=>{const s=Konva.stages[0],b=s.findOne('#'+id).getClientRect();return b.x>=0&&b.y>=160&&b.x+Math.min(20,b.width/2)<s.width()&&b.y+14<s.height()-70;},change.id);
            if(!visible){if(await page.locator('#fitBoard').getAttribute('aria-pressed')==='true')await page.locator('#fitBoard').click();await page.locator('#fitBoard').click();}
            const p=await page.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),box=node.getClientRect(),rect=stage.container().getBoundingClientRect();return {x:rect.left+box.x+Math.min(20,box.width/2),y:rect.top+box.y+Math.min(14,box.height/2)};},change.id);
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
            await page.mouse.dblclick(p.x,p.y);
        };
        await page.locator('#boardCanvas').focus();await page.keyboard.press('t');await page.mouse.click(150,360);
        await page.locator('#textEditor').waitFor();assert.equal(await page.locator('dialog[open]').count(),0);
        const setText=async text=>{await page.waitForFunction(()=>document.activeElement?.id==='boardText'&&!document.querySelector('#textEditor').hasAttribute('aria-busy'));await page.locator('#boardText').evaluate((field,text)=>{field.setValue(DSWhiteboardText.fromText(text));field.dispatchEvent(new Event('input',{bubbles:true}));},text);};
        await setText('Pole koła');await page.keyboard.press('Control+Enter');await page.locator('#textEditor').waitFor({state:'hidden'});await idle();
        let text=(await saved()).find(c=>c.object.textMode);assert.match(text.object.tex,/Pole koła/);
        await openObject(text);await setText('Do anulowania');await page.keyboard.press('Escape');
        assert.match((await saved()).find(c=>c.id===text.id).object.tex,/Pole koła/);
        await openObject(text);await setText('Pole powierzchni');await page.keyboard.press('Control+Enter');await idle();
        text=(await saved()).find(c=>c.id===text.id);assert.match(text.object.tex,/Pole powierzchni/);
        assert.equal((await saved()).filter(c=>c.object.textMode).length,1);
        await page.locator('#insertFormula').click();await page.locator('#mathEditor').waitFor();
        assert.equal(await page.locator('dialog[open]').count(),0);
        await page.locator('#mathInput').fill(String.raw`V=\pi r^2 h`);await page.locator('#submitMath:not([disabled])').waitFor();
        await page.screenshot({path:path.join(output,'whiteboard-inline-equation-20261128.png')});
        await page.locator('#mathInput').press('Enter');await page.locator('#mathEditor').waitFor({state:'hidden'});await idle();
        let formula=(await saved()).find(c=>c.object.type==='formula'&&!c.object.textMode);assert.equal(formula.object.tex,String.raw`V=\pi r^2 h`);
        await openObject(formula);await page.locator('#mathInput').fill(String.raw`S=2\pi r(r+h)`);await page.locator('#submitMath:not([disabled])').waitFor();await page.locator('#mathInput').press('Enter');await idle();
        formula=(await saved()).find(c=>c.id===formula.id);assert.equal(formula.object.tex,String.raw`S=2\pi r(r+h)`);
        await page.locator('#strokeWidth').focus();await page.keyboard.press('End');
        await page.locator('#boardCanvas').focus();await page.locator('[data-tool="diagram:axes"]').evaluate(button=>button.click());await idle();await page.locator('#editGraph').click();await page.locator('#graphExpression').fill('x^2');await page.locator('#submitGraph').click();await idle();
        const plain=(await saved()).find(c=>c.object.shape==='axes');assert.equal(plain.object.stroke,2);
        await page.waitForFunction(id=>{
            const lines=Konva.stages[0].findOne('#'+id)?.find('Line');return lines?.length&&lines.every(line=>line.strokeWidth()===2);
        },plain.id);
        await api(route+'/objects',{id:plain.id,op_id:crypto.randomUUID(),expected_version:plain.version,object:null});
        await page.waitForFunction(id=>!Konva.stages[0].findOne('#'+id),plain.id);
        const trigs=[];
        for(const [index,kind] of ['sin','cos','tan'].entries()){
            if(!await page.locator('#geometryToolbar').isVisible())await page.locator('#toggleGeometry').click();await page.locator(`[data-trig="${kind}"]`).click();await idle();
            const graph=(await saved()).find(c=>c.object.expression===`${kind}(x)`);assert.ok(graph);assert.equal(graph.object.xUnit,'pi');assert.equal(graph.object.stroke,2);
            await move(graph,56+index*500,420);trigs.push(graph);
        }
        await page.waitForFunction(()=>Konva.stages[0].find('.function-curve').length===3);
        await page.waitForFunction(ids=>ids.every((id,index)=>{const node=Konva.stages[0].findOne('#'+id);return node?.x()===56+index*500&&node.y()===420;}),trigs.map(c=>c.id));
        await openObject((await saved()).find(c=>c.id===trigs[0].id));await page.locator('#graphEditor').waitFor();
        await page.locator('#graphMode').selectOption('custom');await page.locator('#graphExpression').fill('2*sin(x)');await page.locator('#submitGraph').click();await idle();
        assert.equal((await saved()).find(c=>c.id===trigs[0].id).object.expression,'2*sin(x)');
        await page.locator('#strokeWidth').focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowRight');
        for(const [index,shape] of ['cylinder','cone','sphere'].entries()){
            if(!await page.locator('#geometryToolbar').isVisible())await page.locator('#toggleGeometry').click();
            await page.locator(`[data-tool="diagram:${shape}"]`).click();
            await page.mouse.move(200,400);await page.mouse.down();await page.mouse.move(440,640,{steps:12});await page.mouse.up();await idle();
            await page.locator('#solidRadius').check();await idle();if(shape!=='sphere'){await page.locator('#solidHeight').check();await idle();}
            const solid=(await saved()).find(c=>c.object.shape===shape);assert.equal(solid.object.showRadius,true);await move(solid,56+index*340,56);
        }
        if(!await page.locator('#geometryToolbar').isVisible())await page.locator('#toggleGeometry').click();
        await page.locator('[data-tool="diagram:plane"]').click();await page.mouse.move(200,400);await page.mouse.down();await page.mouse.move(480,570,{steps:12});await page.mouse.up();await idle();
        const plane=(await saved()).find(c=>c.object.shape==='plane');assert.ok(plane);await move(plane,1110,100);
        await move((await saved()).find(c=>c.id===text.id),56,340);await move((await saved()).find(c=>c.id===formula.id),500,330);
        await page.locator('#toggleGeometry').click();await page.locator('#fitBoard').click();
        await page.screenshot({path:path.join(output,'whiteboard-solid-trig-tools-20261128.png')});
        const download=page.waitForEvent('download');await page.locator('#exportPdf').click();await (await download).saveAs(path.join(output,'whiteboard-solid-trig-tools-20261128.pdf'));
        await page.reload();await page.waitForFunction(()=>Konva.stages[0].find('.function-curve').length===3);
        const reloaded=await saved();assert.equal(reloaded.filter(c=>c.object.showRadius).length,3);assert.equal(reloaded.filter(c=>c.object.type==='formula'&&!c.object.textMode).length,1);
        await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>Konva.stages[0].width()===390);
        await page.locator('#moreToolsToggle').click();await page.locator('#insertFormula').click();await page.locator('#mathInput').fill('x^2+1');await page.locator('#submitMath:not([disabled])').waitFor();
        await page.screenshot({path:path.join(output,'whiteboard-inline-equation-mobile-20261128.png')});
        await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
        await page.locator('#mathInput').press('Escape');assert.deepEqual(errors,[]);
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,inlineText:true,inlineMath:true,cancelAndEdit:true,
            axesAlwaysThin:true,annotatedSolids:3,plane:true,editableTrigPlots:3,reloaded:true,pdf:true,mobile:true,errors}));
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
