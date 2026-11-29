// Interaction checks use fake accounts and a disposable localhost board only.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token);
    const headers={Authorization:'Bearer '+login.token,'Content-Type':'application/json'};
    const api=async(route,body)=>{const r=await fetch(base+route,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;};
    const board=(await api('/api/boards',{title:'Pisak i skala zaznaczonego wykresu'})).board,route='/api/boards/'+board.id;
    const put=async object=> (await api(route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object})).change;
    const graphs=[];
    graphs.push(await put({type:'diagram',shape:'axes',x:28,y:56,width:448,height:336,color:'#202631',stroke:2,xStep:1,yStep:1,functionName:'f',expression:'x^2-2'}));
    graphs.push(await put({type:'diagram',shape:'axes',x:560,y:56,width:448,height:336,color:'#202631',stroke:2,xStep:.5,yStep:2,functionName:'g',expression:'sin(x)',xUnit:'pi'}));
    const text=await put({type:'text',x:28,y:430,text:'f(x) = x² - 2',fontSize:24,color:'#202631',stroke:2});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2}),errors=[];
    await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),login.token);
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    const idle=()=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const saved=async()=> (await api(route)).changes.filter(c=>!c.deleted);
    try{
        await page.goto(base+'/tablica.html?board='+board.id);await idle();
        await page.waitForFunction(()=>Konva.stages[0]?.find('.function-curve').length===2);
        assert.equal(await page.locator('#saveStatus').count(),0);assert.equal(await page.locator('#axesSettings').isVisible(),false);
        const order=await page.evaluate(()=>{
            const pen=document.querySelector('[data-tool="pen"]'),solid=document.querySelector('[data-line-style="solid"]');
            const widths=document.querySelector('.widths').getBoundingClientRect(),calc=document.querySelector('#insertCalculator').getBoundingClientRect(),primary=document.querySelector('.primary-tools').getBoundingClientRect();
            return {solidFollowsPen:pen.nextElementSibling===solid,dashedFollowsSolid:solid.nextElementSibling?.dataset.lineStyle==='dashed',widthsBeforeCalculator:widths.right<=calc.left,primaryBeforeWidths:primary.right<=widths.left};
        });
        for(const [name,result] of Object.entries(order))assert.equal(result,true,name);
        const clickObject=async(key,dx=25,dy=25)=>{
            const p=await page.evaluate(({key,dx,dy})=>{const stage=Konva.stages[0],node=stage.findOne('#'+key),p=node.getAbsolutePosition(),r=stage.container().getBoundingClientRect();return {x:r.left+p.x+dx*stage.scaleX(),y:r.top+p.y+dy*stage.scaleY()};},{key,dx,dy});
            await page.mouse.click(p.x,p.y);
        };
        await page.locator('#boardCanvas').focus();await page.keyboard.press('v');await clickObject(graphs[0].id);
        await page.locator('#axesSettings').waitFor();assert.equal(await page.locator('#axisScaleTitle').textContent(),'Skala f(x)');
        assert.equal(await page.evaluate(()=>Konva.stages[0].findOne('Transformer').nodes()[0].id()),graphs[0].id);
        await page.locator('#axisXStep').fill('2');await page.locator('#axisXStep').press('Tab');await idle();
        let state=await saved();assert.equal(state.find(c=>c.id===graphs[0].id).object.xStep,2);assert.equal(state.find(c=>c.id===graphs[1].id).object.xStep,.5);
        await clickObject(graphs[1].id);assert.equal(await page.locator('#axisScaleTitle').textContent(),'Skala g(x)');assert.equal(await page.locator('#axisXLabel').textContent(),'X (π)');
        assert.equal(await page.locator('#axisXStep').inputValue(),'0.5');
        await page.locator('#axisYStep').fill('3');await page.locator('#axisYStep').press('Tab');await idle();
        state=await saved();assert.equal(state.find(c=>c.id===graphs[1].id).object.yStep,3);assert.equal(state.find(c=>c.id===graphs[0].id).object.yStep,1);
        await page.screenshot({path:path.join(output,'whiteboard-selected-graph-scale-20261128.png')});
        await clickObject(text.id,12,8);assert.equal(await page.locator('#axesSettings').isVisible(),false);
        await clickObject(graphs[0].id);await page.mouse.click(1250,850);assert.equal(await page.locator('#axesSettings').isVisible(),false);
        await clickObject(graphs[0].id);await page.locator('[data-tool="pen"]').click();assert.equal(await page.locator('#axesSettings').isVisible(),false);
        const box=await page.locator('#boardCanvas').boundingBox();
        await page.mouse.move(180,box.y+620);await page.mouse.down();await page.mouse.move(350,box.y+620,{steps:30});
        const draft=await page.evaluate(()=>{
            const stage=Konva.stages[0],layer=stage.findOne('.active-ink'),canvas=layer.getCanvas()._canvas,data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
            let pixels=0;for(let i=3;i<data.length;i+=4)if(data[i])pixels++;
            return {paths:layer.find('Path').length,pixels,cursor:!document.querySelector('#localBoardCursor').hidden,pending:document.querySelector('#boardApp').dataset.pending==='true'};
        });
        assert.equal(draft.paths,1);assert.ok(draft.pixels>50);assert.equal(draft.cursor,true);assert.equal(draft.pending,true);
        await page.mouse.up();await idle();
        assert.equal(await page.evaluate(()=>Konva.stages[0].findOne('.active-ink').getChildren().length),0);
        const ink=(await saved()).find(c=>c.object.type==='pen');assert.ok(ink);assert.ok(ink.object.points.length>=50);
        await page.locator('[data-tool="erase"]').click();await page.mouse.move(265,box.y+595);await page.mouse.down();await page.mouse.move(265,box.y+645,{steps:12});await page.mouse.up();await idle();
        assert.ok((await saved()).some(c=>c.object.type==='erase'));
        const sampleInk=()=>page.evaluate(()=>{
            const layer=Konva.stages[0].getLayers()[1],r=layer.getCanvas().getPixelRatio(),data=layer.getCanvas()._canvas.getContext('2d').getImageData(263*r,617*r,4*r,6*r).data;
            let n=0;for(let i=3;i<data.length;i+=4)if(data[i])n++;return n;
        });
        const erased=await sampleInk();assert.equal(erased,0);
        await page.locator('#boardCanvas').focus();await page.keyboard.press('Control+z');await idle();assert.ok(await sampleInk()>30);
        await page.keyboard.press('Control+y');await idle();assert.equal(await sampleInk(),0);
        await page.reload();await idle();await page.waitForFunction(()=>Konva.stages[0].find('.function-curve').length===2);
        assert.equal(await sampleInk(),0);assert.equal(await page.locator('#axesSettings').isVisible(),false);
        let blockSave=true;
        const saveRoute=base+route+'/objects';
        await page.route(saveRoute,request=>blockSave?request.abort('internetdisconnected'):request.continue());
        const beforeRetry=(await saved()).length;
        await page.mouse.move(450,box.y+620);await page.mouse.down();await page.mouse.move(490,box.y+635,{steps:8});await page.mouse.up();
        await page.locator('#boardToast').filter({hasText:'Brak połączenia.'}).waitFor();
        assert.equal((await saved()).length,beforeRetry);
        blockSave=false;await page.evaluate(()=>window.dispatchEvent(new Event('online')));await idle();
        assert.equal((await saved()).length,beforeRetry+1);await page.unroute(saveRoute);
        for(const width of [390,320]){
            await page.setViewportSize({width,height:844});await page.waitForFunction(width=>Konva.stages[0].width()===width,width);
            assert.equal(await page.locator('[data-line-style="solid"]').isVisible(),false);
            assert.equal(await page.locator('#strokeWidth').isVisible(),false);
            assert.equal(await page.locator('[data-tool="pen"]').isVisible(),true);
            await page.locator('#moreToolsToggle').click();
            assert.equal(await page.locator('[data-line-style="solid"]').isVisible(),true);assert.equal(await page.locator('#strokeWidth').isVisible(),true);
            const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);assert.equal(overflow,false);
            await page.mouse.move(10,10);
            await page.screenshot({path:path.join(output,`whiteboard-pen-tools-${width}-20261128.png`)});
            await page.locator('#moreToolsToggle').click();
        }
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,toolbarOrder:order,noSaveStatus:true,
            scaleOnlyForSelectedGraph:true,scaleDoesNotModifyOtherGraph:true,penPreviewPixels:draft.pixels,pixelEraser:true,undoRedo:true,reloaded:true,retryAfterConnectionLoss:true,mobile:true,errors}));
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
