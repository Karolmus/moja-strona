// Function plotting checks use only the isolated localhost preview.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    const headers={Authorization:'Bearer '+login.token,'Content-Type':'application/json'};
    const board=await fetch(base+'/api/boards',{method:'POST',headers,body:JSON.stringify({title:'Wykresy funkcji'})}).then(r=>r.json());
    assert.ok(board.board?.id);const route=base+'/api/boards/'+board.board.id;
    const saved=()=>fetch(route,{headers}).then(r=>r.json());
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const report=[],errors=[];
    try{
        const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2});
        await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),login.token);
        const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/tablica.html?board='+board.board.id);
        await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.board.id);
        await page.locator('#boardCanvas').focus();await page.locator('[data-tool="diagram:axes"]').evaluate(button=>button.click());await page.locator('#boardApp[data-pending="false"]').waitFor();await page.locator('#editGraph').click();await page.locator('#graphEditor').waitFor();
        await page.locator('#graphExpression').fill('f(x)=x^2-4');await page.locator('#submitGraph').click();
        await page.waitForFunction(()=>Konva.stages[0].find('.function-curve').length>0);
        await page.locator('#undoBoard:not([disabled])').waitFor();
        let graph=(await saved()).changes.find(change=>change.object?.expression);
        assert.equal(graph.object.expression,'x^2-4');assert.equal(Object.hasOwn(graph.object,'points'),false);
        assert.equal(graph.object.x%28,0);assert.equal(graph.object.y%28,0);
        await page.screenshot({path:path.join(output,'whiteboard-function-parabola-20261128.png')});
        await page.reload();await page.waitForFunction(()=>Konva.stages[0].find('.function-curve').length>0);
        await page.waitForFunction(()=>{
            const canvas=Konva.stages[0].getLayers()[1].getCanvas()._canvas,data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
            let purple=0;for(let i=0;i<data.length;i+=4)if(data[i]>75&&data[i]<160&&data[i+1]<90&&data[i+2]>100&&data[i+3]>80)purple++;return purple>100;
        });
        const pixel=await page.evaluate(()=>{
            const canvas=Konva.stages[0].getLayers()[1].getCanvas()._canvas,data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
            let purple=0;for(let i=0;i<data.length;i+=4)if(data[i]>75&&data[i]<160&&data[i+1]<90&&data[i+2]>100&&data[i+3]>80)purple++;
            return purple;
        });assert.ok(pixel>100,'The saved graph must have a visible nonblank curve.');
        await page.locator('#boardCanvas').focus();await page.keyboard.press('v');
        const location=await page.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),rect=stage.container().getBoundingClientRect();return {x:rect.left+stage.x()+node.x()*stage.scaleX()+node.getAttr('worldBounds').width/2,y:rect.top+stage.y()+node.y()*stage.scaleY()+196};},graph.id);
        await page.mouse.dblclick(location.x,location.y);await page.locator('#graphEditor').waitFor();
        assert.equal(await page.locator('#graphExpression').inputValue(),'x^2-4');
        await page.locator('#graphExpression').fill('1/(x-1)');await page.locator('#submitGraph').click();
        await page.waitForFunction(()=>Konva.stages[0].find('.function-curve').some(group=>group.getChildren().length>=2));
        await page.locator('#undoBoard:not([disabled])').waitFor();
        graph=(await saved()).changes.find(change=>change.id===graph.id);assert.equal(graph.object.expression,'1/(x-1)');
        const downloadPromise=page.waitForEvent('download');await page.locator('#exportPdf').click();
        await (await downloadPromise).saveAs(path.join(output,'whiteboard-functions-20261128.pdf'));
        await page.setViewportSize({width:390,height:844});await page.locator('#boardCanvas').focus();await page.locator('[data-tool="diagram:axes"]').evaluate(button=>button.click());await page.locator('#boardApp[data-pending="false"]').waitFor();await page.locator('#editGraph').click();
        await page.locator('#graphExpression').fill('import("x")');await page.locator('#submitGraph').click();
        await page.locator('#graphError').filter({hasText:'Sprawdź wzór funkcji.'}).waitFor();
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await page.screenshot({path:path.join(output,'whiteboard-function-dialog-mobile-20261128.png')});
        await page.locator('[data-cancel-editor="graph"]').click();
        report.push({savedExpressionOnly:true,reloadedCurvePixels:pixel,editedGraph:true,domainGap:true,pdf:true,mobile:true});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.board.id,report,errors}));
        await context.close();
    }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
