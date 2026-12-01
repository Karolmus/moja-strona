// Disposable localhost boards only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.equal(r.status,200);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    const api=async(route,body)=>{const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;};
    const newBoard=async title=>(await api('/api/boards',{owner_id:student.user.id,title})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),errors=[],metrics=[];
    const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1,acceptDownloads:true});
    await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:teacher.token,email:teacher.user.email});
    const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));
    const idle=()=>page.locator('#boardApp[data-pending="false"]').waitFor({timeout:60000}),frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const board=await newBoard('Kropki i przewijanie tablic wzorów'),route='/api/boards/'+board.id;
        await page.goto(base+'/tablica.html?board='+board.id);await idle();
        await page.locator('#toggleGeometry').click();await page.locator('[data-tool="pen"]').click();
        await page.evaluate(()=>{
            window.pdfButtonChanges=[];new MutationObserver(changes=>window.pdfButtonChanges.push(...changes.map(change=>change.target.id+':'+change.attributeName))).observe(document.querySelector('#exportPdf'),{attributes:true,attributeFilter:['disabled','style','class']});
            new MutationObserver(changes=>window.pdfButtonChanges.push(...changes.map(change=>change.target.id+':'+change.attributeName))).observe(document.querySelector('#insertDocument'),{attributes:true,attributeFilter:['disabled','style','class']});
        });
        const points=[];
        for(let i=0;i<80;i++){const p={x:400+i%16*14,y:420+Math.floor(i/16)*18};points.push(p);await page.mouse.click(p.x,p.y);}
        for(let i=0;i<10;i++){const p={x:700+i*14,y:520};points.push(p);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+1.5,p.y+1);await page.mouse.up();}
        await idle();
        let rows=(await api(route)).changes.filter(row=>row.object?.type==='pen');assert.equal(rows.length,90,'Every click must save one dot.');
        const pixels=await page.evaluate(points=>{
            const stage=Konva.stages[0],layers=stage.getLayers();return points.map(p=>layers.reduce((count,layer)=>{
                const canvas=layer.getCanvas(),ratio=canvas.getPixelRatio(),r=stage.container().getBoundingClientRect(),data=canvas._canvas.getContext('2d').getImageData(Math.round((p.x-r.x-2)*ratio),Math.round((p.y-r.y-2)*ratio),Math.ceil(5*ratio),Math.ceil(5*ratio)).data;
                for(let i=3;i<data.length;i+=4)if(data[i])count++;return count;
            },0));
        },points);assert.ok(pixels.every(n=>n>0),JSON.stringify(pixels));
        await page.locator('#toggleGeometry').click();await page.locator('[data-tool="rect"]').click();await page.mouse.move(900,400);await page.mouse.down();await page.mouse.move(1040,480,{steps:5});await page.mouse.up();await idle();
        await page.mouse.click(1100,530);await idle();rows=(await api(route)).changes.filter(row=>row.object?.type==='pen');assert.equal(rows.length,91,'First click after placing a figure must draw a dot.');
        assert.deepEqual(await page.evaluate(()=>window.pdfButtonChanges),[]);
        await page.locator('#showSheets').click();await page.locator('#sheetSource').selectOption('wzory_fizykochemiczne_EM2023.pdf');
        await page.waitForFunction(()=>document.querySelectorAll('#sheetPages .sheet-page').length===24&&document.querySelector('#sheetPage').dataset.ready==='true');
        const viewport=await page.locator('#sheetViewport').boundingBox();await page.mouse.move(viewport.x+viewport.width/2,viewport.y+viewport.height/2);await page.mouse.wheel(0,1700);
        await page.waitForFunction(()=>Number(document.querySelector('#sheetPageNumber').value)>1);
        for(const n of [8,16,24,1,8]){
            await page.locator('#sheetPageNumber').fill(String(n));await page.locator('#sheetPageNumber').dispatchEvent('change');
            await page.locator(`#sheetPages [data-page="${n}"][data-ready="true"]`).waitFor();await frame();
        }
        assert.equal(await page.locator('#sheetPageNumber').inputValue(),'8');
        const loaded=await page.locator('#sheetPages [data-ready="true"]').count();assert.ok(loaded<=5,'Bounded raster cache: '+loaded);
        assert.ok(await page.locator('#sheetPages canvas').evaluateAll(canvases=>canvases.filter(c=>c.width>1).length)<=6);
        await page.locator('#sheetCrop').click();const canvas=await page.locator('#sheetPages [data-page="8"] canvas').boundingBox();
        await page.mouse.move(canvas.x+70,canvas.y+110);await page.mouse.down();await page.mouse.move(canvas.x+360,canvas.y+250,{steps:6});await page.mouse.up();
        if(await page.locator('#cutFormula').isDisabled()){
            console.error(await page.evaluate(p=>({p,crop:document.querySelector('#sheetCrop').getAttribute('aria-pressed'),page:document.querySelector('#sheetPageNumber').value,scroll:document.querySelector('#sheetViewport').scrollTop,hit:document.elementFromPoint(p.x+70,p.y+110)?.outerHTML.slice(0,250),selected:[...document.querySelectorAll('.sheet-selection:not([hidden])')].map(e=>({style:e.getAttribute('style'),page:e.parentElement.dataset.page})),ready:[...document.querySelectorAll('#sheetPages [data-ready="true"]')].map(e=>e.dataset.page)}),canvas));
            await page.screenshot({path:path.join(out,'whiteboard-sheet-scroll-crop-debug.png'),scale:'css'});
        }
        await page.locator('#cutFormula:not([disabled])').waitFor();await page.screenshot({path:path.join(out,'whiteboard-continuous-formula-sheets.png'),scale:'css'});
        const upload=page.waitForResponse(r=>r.url().endsWith('/images')&&r.request().method()==='POST');await page.locator('#cutFormula').click();assert.equal((await upload).status(),201);await page.locator('#sheetDialog').waitFor({state:'hidden'});await idle();
        assert.equal(await page.locator('#sheetPages canvas').count(),0);
        await page.setViewportSize({width:390,height:844});await page.locator('#moreToolsToggle').click();await page.locator('#showSheets').click();await page.waitForFunction(()=>document.querySelector('#sheetPage')?.dataset.ready==='true');
        assert.equal(await page.locator('#sheetCrop').getAttribute('aria-pressed'),'false');assert.equal(await page.locator('#sheetPage').evaluate(el=>getComputedStyle(el).touchAction),'pan-y');
        const mobile=await page.locator('#sheetViewport').boundingBox();await page.mouse.move(mobile.x+100,mobile.y+100);await page.mouse.wheel(0,800);await page.waitForFunction(()=>Number(document.querySelector('#sheetPageNumber').value)>1);
        await page.locator('#sheetViewport').evaluate(el=>{el.scrollTop=0;});await frame();
        const touch=await context.newCDPSession(page);await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
        await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:160,y:550,id:1}]});
        for(let i=1;i<=12;i++){await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:160,y:550-i*24,id:1}]});await frame();}
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForFunction(()=>document.querySelector('#sheetViewport').scrollTop>80);
        await touch.send('Emulation.setTouchEmulationEnabled',{enabled:false});await touch.detach();
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(out,'whiteboard-continuous-sheets-mobile.png'),scale:'css'});await page.keyboard.press('Escape');
        for(const [width,height] of [[1920,1080],[1366,768],[390,844]]){
            await page.setViewportSize({width,height});const board=await newBoard('Skala PDF '+width);await page.goto(base+'/tablica.html?board='+board.id);await idle();
            await page.locator('#imageFile').setInputFiles('/private/tmp/ds-board-import-qa/pages.pdf');await page.locator('#importPdfPages:not([disabled])').waitFor();await page.locator('#importPdfPages').fill('1, 3');await page.locator('#insertPdfPages').click();await page.locator('#importPdfDialog').waitFor({state:'hidden',timeout:60000});await idle();
            const images=(await api('/api/boards/'+board.id)).changes.filter(row=>row.object?.type==='image').sort((a,b)=>a.order-b.order);assert.equal(images.length,2);
            const fit=await page.evaluate(id=>{
                const stage=Konva.stages[0],node=stage.findOne('#'+id),r=node.getClientRect(),workspace=document.querySelector('#workspace').getBoundingClientRect();return {scale:stage.scaleX(),box:r,width:stage.width(),height:stage.height(),workspaceY:workspace.y};
            },images[0].id);metrics.push({width,height,...fit});assert.equal(fit.scale,1);assert.ok(fit.box.x>=0&&fit.box.y>=0&&fit.box.x+fit.box.width<=fit.width+1&&fit.box.y+fit.box.height<=fit.height-50,JSON.stringify(fit));
            assert.ok(Math.abs(images[1].object.y-images[0].object.y-images[0].object.height-84)<.1);
            if(width===1366)await page.screenshot({path:path.join(out,'whiteboard-import-pdf-at-100.png'),scale:'css'});
        }
        await page.setViewportSize({width:1366,height:768});await frame();const download=page.waitForEvent('download');await page.locator('#exportPdf').click();
        assert.match((await download).suggestedFilename(),/\.pdf$/);await page.locator('#exportPdf[aria-busy="false"]').waitFor();
        assert.deepEqual(errors,[]);console.log(JSON.stringify({singleClicksSaved:91,allDotsVisible:true,noPdfButtonFlicker:true,continuousSheetScroll:true,cropFromScrolledPage:true,boundedPageCache:loaded,mobileScroll:true,touchScroll:true,pdfPagesFitAt100:true,pdfExportWorks:true,metrics,errors},null,2));
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
