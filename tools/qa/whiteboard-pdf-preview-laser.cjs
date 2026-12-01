// Isolated localhost preview. No production accounts, files or progress are modified.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf',pdf='/private/tmp/ds-board-import-qa/pages.pdf';
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    const board=(await api(teacher,'/api/boards',{owner_id:student.user.id,title:'Podgląd tablicy - PDF i laser'})).board,route='/api/boards/'+board.id;
    const add=object=>api(teacher,route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object});
    const graph=(await add({type:'diagram',shape:'axes',x:280,y:280,width:448,height:392,stroke:2,color:'#202631',expression:'x^2-4',functionName:'f',functionRefs:{},xStep:1,yStep:1})).change;
    await add({type:'text',x:840,y:280,width:700,height:70,text:'Wyznacz miejsca zerowe funkcji.',fontSize:28,color:'#202631'});
    await add({type:'formula',x:840,y:390,width:600,height:60,tex:String.raw`x^{2}-4=(x-2)(x+2)`,fontSize:30,color:'#255376'});
    await add({type:'formula',x:840,y:480,width:400,height:60,tex:String.raw`x_1=-2,\quad x_2=2`,fontSize:30,color:'#255376'});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],metrics=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor({timeout:60000}),frame=p=>p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html?board='+board.id);await idle(t);
        await t.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id)?.findOne('.function-curve'),graph.id);
        const order=await t.locator('.primary-tools').evaluate(root=>[...root.children].map(node=>node.dataset.lineStyle||node.classList.contains('widths')&&'widths'||node.classList.contains('color-picker')&&'colors'||node.dataset.tool||node.id));
        assert.deepEqual(order.slice(order.indexOf('solid'),order.indexOf('solid')+4),['solid','widths','colors','dashed']);
        const revision=(await api(teacher,route)).board.revision;
        await t.locator('#imageFile').setInputFiles(pdf);await t.locator('.pdf-page-card[data-ready="true"]').first().waitFor();
        assert.equal(await t.locator('.pdf-page-card').count(),4);assert.equal(await t.locator('.pdf-page-card input:checked').count(),4);
        assert.ok(await t.locator('.pdf-page-preview').first().evaluate(button=>button.parentElement.getBoundingClientRect().right-button.getBoundingClientRect().right<8));
        await t.locator('#importPdfNone').click();assert.equal(await t.locator('#insertPdfPages').isDisabled(),true);
        await t.locator('[data-page="2"] input').check();await t.locator('[data-page="4"] input').check();assert.equal(await t.locator('#importPdfPages').inputValue(),'2, 4');
        await t.locator('#importPdfPages').fill('1, 3-4');assert.equal(await t.locator('.pdf-page-card input:checked').count(),3);await t.locator('[data-page="4"] input').uncheck();assert.equal(await t.locator('#importPdfPages').inputValue(),'1, 3');
        await t.locator('[aria-label="Podgląd strony 3"]').click();await t.waitForFunction(()=>document.querySelector('#importPdfPreviewCanvas').width>1000&&document.querySelector('#importPdfPreviewMessage').textContent==='');
        assert.equal(await t.locator('#importPdfPreviewNumber').textContent(),'Strona 3');
        await t.screenshot({path:path.join(out,'whiteboard-pdf-preview-dialog.png'),scale:'css'});
        await t.locator('#closePdfPreview').click();await t.locator('[aria-label="Podgląd strony 1"]').click();await t.locator('[aria-label="Podgląd strony 4"]').click();await t.waitForFunction(()=>document.querySelector('#importPdfPreviewNumber').textContent==='Strona 4'&&document.querySelector('#importPdfPreviewMessage').textContent==='');
        await t.locator('#closePdfPreview').click();
        for(const width of [320,390,768,1366]){
            await t.setViewportSize({width,height:900});await frame(t);assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            const r=await t.locator('#importPdfDialog').boundingBox();assert.ok(r.x>=0&&r.x+r.width<=width);
            await t.locator('[aria-label="Podgląd strony 3"]').click();await t.waitForFunction(()=>document.querySelector('#importPdfPreviewMessage').textContent==='');
            if(width===390)await t.screenshot({path:path.join(out,'whiteboard-pdf-preview-mobile390.png'),scale:'css'});await t.locator('#closePdfPreview').click();
        }
        await t.keyboard.press('Escape');await idle(t);assert.equal((await api(teacher,route)).board.revision,revision);
        assert.equal(await t.locator('.pdf-page-card').count(),0);assert.equal(await t.locator('#importPdfPreviewCanvas').evaluate(canvas=>canvas.width),1);
        await t.locator('#imageFile').setInputFiles('wzory_fizykochemiczne_EM2023.pdf');await t.locator('.pdf-page-card[data-ready="true"]').first().waitFor();assert.equal(await t.locator('.pdf-page-card').count(),24);
        assert.ok(await t.locator('.pdf-page-card[data-ready="true"]').count()<24);await t.locator('#cancelPdfImport').click();await idle(t);
        await t.locator('#imageFile').setInputFiles({name:'broken.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a PDF')});await t.locator('#importPdfMessage').filter({hasText:'Nie udało się'}).waitFor();await t.locator('#cancelPdfImport').click();await idle(t);
        await t.locator('#imageFile').setInputFiles(pdf);await t.locator('#importPdfPages:not([disabled])').waitFor();await t.locator('#importPdfPages').fill('0');assert.equal(await t.locator('#insertPdfPages').isDisabled(),true);
        await t.locator('#importPdfPages').fill('1, 3');await t.locator('#insertPdfPages').click();await t.locator('#importPdfDialog').waitFor({state:'hidden',timeout:60000});await idle(t);
        const images=(await api(teacher,route)).changes.filter(c=>c.object?.type==='image').sort((a,b)=>a.order-b.order);assert.equal(images.length,2);
        assert.equal(images[0].object.x,images[1].object.x);assert.ok(Math.abs(images[1].object.y-images[0].object.y-images[0].object.height-84)<.1);
        for(let i=0;i<2;i++){await t.locator('#undoBoard:not(:disabled)').click();await idle(t);}
        for(const width of [1920,1366,1280,1024,900,768,651,650,390,320]){
            await t.setViewportSize({width,height:900});await frame(t);
            if(width<=650){await t.locator('#moreToolsToggle').click();await t.locator('#strokeWidth').waitFor();assert.equal(await t.locator('.quick-color:visible').count(),6);}
            const state=await t.evaluate(()=>({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,outside:[...document.querySelectorAll('.board-toolbar button,.board-toolbar input')].map(node=>node.getBoundingClientRect()).filter(r=>r.width&&r.height).some(r=>r.left<0||r.right>innerWidth+1)}));metrics.push(state);assert.equal(state.overflow,false,JSON.stringify(state));assert.equal(state.outside,false,JSON.stringify(state));
            if(width<=650)await t.locator('#moreToolsToggle').click();
        }
        await t.setViewportSize({width:1920,height:1080});await frame(t);await t.locator('#fitBoard').click();await frame(t);
        const s=await open(student);await s.goto(base+'/tablica.html?board='+board.id);await idle(s);await s.locator('#fitBoard').click();
        await t.locator('[data-tool="laser"]').click();const beforeLaser=(await api(teacher,route)).board.revision;
        await t.locator('#boardToast').waitFor({state:'hidden'});
        const position=await t.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),p=node.getAbsolutePosition(),r=stage.container().getBoundingClientRect();return {x:r.x+p.x+448*stage.scaleX()*.5,y:r.y+p.y+392*stage.scaleY()*.55};},graph.id);
        await t.mouse.move(position.x+100,position.y);await t.mouse.down();
        for(let i=1;i<=16;i++){const angle=i/16*Math.PI*1.6;await t.mouse.move(position.x+100*Math.cos(angle),position.y+55*Math.sin(angle));await t.waitForTimeout(20);}
        await s.locator('#boardLaser [data-laser]:not([data-laser="local"]) [data-laser-core]').waitFor({state:'attached'});
        assert.ok(await t.locator('#boardLaser path').evaluateAll(paths=>paths.some(path=>path.getAttribute('d').includes('Q'))));
        await t.screenshot({path:path.join(out,'whiteboard-preview-after-pdf-laser.png'),scale:'css'});await t.mouse.up();
        await t.waitForFunction(()=>document.querySelector('#boardLaser').children.length===0);await s.waitForFunction(()=>document.querySelector('#boardLaser').children.length===0);
        assert.equal((await api(teacher,route)).board.revision,beforeLaser);assert.deepEqual(errors,[]);
        fs.writeFileSync(path.join(out,'whiteboard-latest-preview.json'),JSON.stringify({url:base+'/tablica.html?board='+board.id,title:board.title}));
        console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,title:board.title,graphicalSelection:true,fullPagePreview:true,rapidPreviewSwitch:true,lazyThumbnails:true,cleanupOnClose:true,selectedPagesInOrder:true,cancelAndInvalidPdfSafe:true,settingsAfterSolidLine:true,smoothSharedLaser:true,laserFadesAndDoesNotSave:true,responsive:true,metrics,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
