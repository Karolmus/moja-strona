// UI checks use only the isolated localhost preview and its fake admin account.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
const output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})}).then(r=>r.json());
    assert.ok(login.token);
    const api=async(route,options={})=>{
        const response=await fetch(base+route,{...options,headers:{Authorization:'Bearer '+login.token,'Content-Type':'application/json',...options.headers}});
        assert.ok(response.ok,await response.clone().text());return response.json();
    };
    const board=(await api('/api/boards',{method:'POST',body:JSON.stringify({title:'Test ostrości i zapisu'})})).board;
    const route='/api/boards/'+board.id;
    const put=object=>api(route+'/objects',{method:'POST',body:JSON.stringify({id:randomUUID(),op_id:randomUUID(),expected_version:0,object})});
    const source=fs.readFileSync(path.join(__dirname,'../../zadania/kurs/mp/lekcja_8/3.png'));
    const image=await api(route+'/images',{method:'POST',headers:{'Content-Type':'image/png'},body:source});
    await put({type:'header',x:0,y:0,width:840,height:56,color:'#263747',stroke:1,title:'Lekcja 8 – zadanie 3',topic:'funkcja liniowa',maxPoints:2,section:'zadania',course:'mp'});
    await put({type:'image',x:0,y:70,width:840,height:image.height*840/image.width,imageId:image.image_id});
    await put({type:'pen',x:50,y:460,color:'#202631',stroke:2,smooth:true,points:[0,0,4,3,8,7,12,13,16,21,20,29,24,35,28,38,32,39,36,36,40,29,44,19,48,8,52,0]});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const report=[];
    try{
        for(const mobile of [false,true]){
            const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},deviceScaleFactor:mobile?3:2,isMobile:mobile,hasTouch:mobile});
            await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),login.token);
            const page=await context.newPage(),errors=[];
            page.on('pageerror',error=>errors.push(error.message));
            await page.goto(base+'/tablica.html?board='+board.id);
            await page.locator('#boardApp[data-pending="false"]').waitFor();
            await page.waitForFunction(()=>document.querySelectorAll('#boardImages img').length===2&&[...document.querySelectorAll('#boardImages img')].every(img=>img.complete&&img.naturalWidth));
            assert.equal(await page.locator('[data-tool="pen"]').getAttribute('aria-pressed'),'true');
            if(mobile){
                assert.equal(await page.locator('#drawingTools').isVisible(),false);
                await page.locator('#moreToolsToggle').click();
            }
            const groups=await page.evaluate(()=>{
                const primary=document.querySelector('.primary-tools').getBoundingClientRect(),rest=document.querySelector('#drawingTools').getBoundingClientRect();
                return {primary:{x:primary.x,y:primary.y,right:primary.right,bottom:primary.bottom},rest:{x:rest.x,y:rest.y,right:rest.right,bottom:rest.bottom}};
            });
            assert.ok(groups.primary.right<=groups.rest.x||groups.primary.bottom<=groups.rest.y,'The primary tools cannot overlap the other tools.');
            if(mobile)await page.locator('#moreToolsToggle').click();
            await page.locator('#zoomOut').click();await page.locator('#zoomOut').click();
            assert.equal(await page.locator('#zoomValue').textContent(),'64%');
            await page.locator('#zoomValue').click();
            assert.equal(await page.locator('#zoomValue').textContent(),'100%');
            await page.locator('#boardCanvas').focus();await page.locator('[data-tool="diagram:axes"]').evaluate(button=>button.click());
            await page.locator('#boardApp[data-pending="false"]').waitFor();
            await page.locator('#editGraph').click();await page.locator('#graphEditor').waitFor();await page.locator('[data-cancel-editor="graph"]').click();
            await page.locator('#boardCanvas').focus();await page.keyboard.press('Delete');await page.locator('#boardApp[data-pending="false"]').waitFor();
            await page.keyboard.press('w');
            const canvas=await page.locator('#boardCanvas').boundingBox();
            await page.mouse.move(180,canvas.y+500);await page.mouse.down();await page.mouse.move(260,canvas.y+530,{steps:25});await page.mouse.up();
            await page.locator('#boardApp[data-pending="false"]').waitFor();
            const state=await page.evaluate(()=>{
                const canvas=Konva.stages[0].getLayers()[1].getCanvas(),ratio=canvas.getPixelRatio();
                const data=canvas._canvas.getContext('2d').getImageData(170*ratio,490*ratio,100*ratio,60*ratio).data;
                let inkPixels=0;for(let i=3;i<data.length;i+=4)if(data[i]>0)inkPixels++;
                return {overflow:document.documentElement.scrollWidth>window.innerWidth,ratio,
                    badgeCount:document.querySelectorAll('[data-shortcut]').length,inkPixels};
            });
            assert.equal(state.overflow,false);assert.equal(state.ratio,mobile?3:2);assert.equal(state.badgeCount,8);
            assert.ok(state.inkPixels>20,'The pen must paint nonblank pixels at native screen resolution.');
            assert.equal(errors.length,0,errors.join('\n'));
            if(mobile)await page.locator('#fitBoard').click();
            await page.screenshot({path:path.join(output,`whiteboard-crisp-${mobile?'mobile':'desktop'}-20261128.png`)});
            if(!mobile){
                const downloadPromise=page.waitForEvent('download');await page.locator('#exportPdf').click();
                const download=await downloadPromise;await download.saveAs(path.join(output,'whiteboard-crisp-20261128.pdf'));
            }
            if(mobile){
                await page.setViewportSize({width:320,height:760});
                assert.equal(await page.locator('#drawingTools').isVisible(),false);
                assert.equal(await page.locator('[data-tool="hand"]').isVisible(),true);
                assert.equal(await page.locator('[data-tool="pen"]').isVisible(),true);
                await page.locator('#moreToolsToggle').click();
                const primary=await page.locator('.primary-tools').boundingBox(),rest=await page.locator('#drawingTools').boundingBox();
                assert.ok(primary.x+primary.width<=rest.x||primary.y+primary.height<=rest.y);
                assert.ok(primary.y+primary.height<=rest.y,'The expanded drawer follows the primary tools on small phones.');
                const buttons=await page.locator('#drawingTools .icon-button:visible').all();
                for(let i=1;i<buttons.length;i++){
                    const previous=await buttons[i-1].boundingBox(),current=await buttons[i].boundingBox();
                    assert.ok(previous.x+previous.width<=current.x+.1,'Tool buttons must not overlap.');
                }
                assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
                await page.screenshot({path:path.join(output,'whiteboard-tool-groups-320-20261128.png')});
            }
            report.push({mobile,...state,errors});await context.close();
        }
        const student=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-student-mp@example.test',password:'local-preview-password'})}).then(r=>r.json());
        assert.ok(student.token);
        const studentHeaders={Authorization:'Bearer '+student.token,'Content-Type':'application/json'};
        const studentBoard=await fetch(base+'/api/boards',{method:'POST',headers:studentHeaders,body:JSON.stringify({title:'Test narzędzia ucznia'})}).then(r=>r.json());
        const studentContext=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true});
        await studentContext.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),student.token);
        const studentPage=await studentContext.newPage();
        await studentPage.goto(base+'/tablica.html?board='+studentBoard.board.id);
        await studentPage.locator('[data-tool="hand"][aria-pressed="true"]').waitFor();
        await studentPage.waitForFunction(id=>document.querySelector('#boardSelect').value===id,studentBoard.board.id);
        const beforePan=await studentPage.evaluate(()=>Konva.stages[0].position());
        const workspace=await studentPage.locator('#boardCanvas').boundingBox();
        await studentPage.mouse.move(100,workspace.y+400);await studentPage.mouse.down();await studentPage.mouse.move(180,workspace.y+450,{steps:15});await studentPage.mouse.up();
        const afterPan=await studentPage.evaluate(()=>Konva.stages[0].position());
        assert.notDeepEqual(afterPan,beforePan,'The default student tool must actually move the board.');
        const saved=await fetch(base+'/api/boards/'+studentBoard.board.id,{headers:studentHeaders}).then(r=>r.json());
        assert.equal(saved.changes.length,0,'Dragging as a newly logged-in student must pan, not draw.');
        await studentPage.reload();await studentPage.locator('[data-tool="hand"][aria-pressed="true"]').waitFor();
        await studentPage.screenshot({path:path.join(output,'whiteboard-student-hand-default-20261128.png')});
        report.push({studentDefault:'hand',drawnObjectsAfterPan:saved.changes.length});
        await studentContext.close();
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,views:report}));
    }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
