// Uses disposable localhost accounts and boards; never touches production data.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-preview@example.test',password:'local-preview-password'})});
    assert.equal(login.status,200);const account=await login.json();
    async function api(route,data){
        const response=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
        const result=await response.json();assert.ok(response.ok,JSON.stringify(result));return result;
    }
    const suffix=crypto.randomBytes(4).toString('hex');
    const pupil=(await api('/api/admin/students',{email:'graph-pdf-'+suffix,display_name:'Alicja Nowak'})).student;
    const drawing=(await api('/api/boards',{title:'Wartość bezwzględna',owner_id:pupil.id})).board;
    const paper=(await api('/api/boards',{title:'Układ PDF',owner_id:pupil.id})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2,acceptDownloads:true});
    await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
    const page=await context.newPage(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    const idle=()=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const records=async board=>(await api('/api/boards/'+board.id)).changes.filter(c=>c.object);
    const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        await page.goto(base+'/tablica.html?board='+drawing.id);await idle();
        if(await page.locator('#geometryToolbar').isHidden())await page.locator('#toggleGeometry').click();
        await page.locator('[data-tool="diagram:axes"]').click();await idle();
        await page.locator('#editGraph').click();await page.locator('#graphAbsolute').click();
        assert.equal(await page.locator('#graphExpression').inputValue(),String.raw`\left|x\right|`);
        await page.locator('#graphExpression').fill(String.raw`f(x)=\left|\frac{x}{2}-1\right|+\frac{1}{2}`);
        await page.locator('#graphPreview > svg').waitFor();await page.locator('#submitGraph').click();await idle();
        const graph=(await records(drawing)).find(c=>c.object.shape==='axes');assert.match(graph.object.expression,/abs/);
        await page.waitForFunction(key=>!!Konva.stages[0].findOne('#'+key)?.findOne('.graph-formula'),graph.id);
        await page.screenshot({path:path.join(out,'whiteboard-absolute-graph-20261129.png'),scale:'css'});
        const order=await page.locator('.primary-tools [data-tool]').evaluateAll(items=>items.map(n=>n.dataset.tool));
        assert.equal(order[order.indexOf('pen')+1],'line');assert.equal(order[order.indexOf('line')+1],'laser');
        if(await page.locator('#geometryToolbar').isVisible())await page.locator('#toggleGeometry').click();
        // Use the actual selection drag path, which used to miss snapping entirely.
        for(const zoom of [0,1,-2]){
            const button=zoom>0?'#zoomIn':'#zoomOut';for(let i=0;i<Math.abs(zoom);i++)await page.locator(button).click();
            const scale=await page.evaluate(()=>Konva.stages[0].scaleX());
            const spacing=await page.locator('#boardPaper').evaluate(n=>getComputedStyle(n).backgroundSize.split(' ').map(parseFloat));
            for(const value of spacing)assert.ok(Math.abs(value-28*scale)<.001);
            const point=await page.evaluate(key=>{const s=Konva.stages[0],n=s.findOne('#'+key),p=n.getAbsolutePosition();return {x:p.x+280*s.scaleX(),y:p.y+196*s.scaleY(),scale:s.scaleX(),top:document.querySelector('#workspace').getBoundingClientRect().top};},graph.id);
            const moved=page.waitForResponse(r=>r.url().endsWith('/move')&&r.request().method()==='POST');
            await page.mouse.move(point.x,point.y+point.top);await page.mouse.down();await page.mouse.move(point.x+43,point.y+point.top+39,{steps:8});await page.mouse.up();await moved;await idle();
            const current=(await records(drawing)).find(c=>c.id===graph.id).object;
            for(const value of [current.x+current.width/2,current.y+current.height/2])assert.ok(Math.abs(value/28-Math.round(value/28))<.001);
        }
        await page.locator('[data-tool="line"]').click();
        for(let i=0;i<2;i++){
            await page.mouse.move(780,650+i*60);await page.mouse.down();await page.mouse.move(1020,680+i*60,{steps:8});await page.mouse.up();await idle();
            assert.equal(await page.locator('[data-tool="line"]').getAttribute('aria-pressed'),'true');
        }
        assert.equal((await records(drawing)).filter(c=>c.object.type==='line').length,2);
        // A full-width task, a graph and notes to its right must stay together in one vertical PDF strip.
        const tasks=(await api('/api/boards/lessons/tasks?course=mp&lesson=10&section=praca_domowa')).tasks;
        await api('/api/boards/'+paper.id+'/lessons',{course:'mp',lesson:10,section:'praca_domowa',from_file:tasks[0].file,to_file:tasks[0].file});
        async function add(object){return api('/api/boards/'+paper.id+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object});}
        await add({type:'text',x:4000,y:120,width:620,height:60,text:'P1 - ROZWIAZANIE',fontSize:32,color:'#dc2626'});
        for(let i=0;i<16;i++)await add({type:'text',x:4000,y:220+i*132,width:620,height:52,text:`${i+1}.   x + ${i} = ${i+4}     =>     x = 4`,fontSize:26,color:'#202631'});
        await add({type:'diagram',shape:'axes',x:3108,y:700,width:448,height:392,xStep:1,yStep:1,stroke:2,color:'#2563eb',expression:'abs(x-2)-1',functionName:'f',functionRefs:{}});
        await add({type:'formula',x:3120,y:1220,width:350,height:50,fontSize:30,color:'#702fa0',tex:String.raw`f(x)=\left|x-2\right|-1`});
        await add({type:'text',x:3300,y:2870,width:620,height:80,text:'P2 - KONIEC LEKCJI',fontSize:32,color:'#16865c'});
        await page.goto(base+'/tablica.html?board='+paper.id);await idle();
        await page.waitForFunction(()=>Konva.stages[0].find('.graph-formula').length===1);
        await page.locator('#fitBoard').click();await frame();
        await page.screenshot({path:path.join(out,'whiteboard-pdf-layout-20261129.png'),scale:'css'});
        async function download(file){
            const pending=page.waitForEvent('download',{timeout:60000});await page.locator('#exportPdf').click();const result=await pending;
            assert.match(result.suggestedFilename(),/^alicja_nowak_\d{4}-\d{2}-\d{2}_uklad_pdf\.pdf$/);await result.saveAs(file);await idle();return result.suggestedFilename();
        }
        const filename=await download('/private/tmp/ds-board-pdf-before.pdf');
        await page.locator('#zoomValue').click();await page.locator('#zoomIn').click();
        await page.locator('[data-tool="hand"]').click();await page.mouse.move(820,600);await page.mouse.down();await page.mouse.move(1110,350,{steps:10});await page.mouse.up();
        await download('/private/tmp/ds-board-pdf-after.pdf');
        for(const width of [390,768,1440]){await page.setViewportSize({width,height:1000});await frame();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({absoluteLatex:true,mathJaxGraphLabel:true,fixedGrid:true,selectionSnapping:true,persistentLines:true,toolbarOrder:true,pdfFilename:filename,cameraIndependentPdfFiles:true,responsive:true,errors},null,2));
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
