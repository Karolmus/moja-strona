// Disposable localhost accounts and board only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test','local-preview-password');
    async function api(route,body){const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const pupil=await api('/api/admin/students',{email:'lasso-graph-'+Date.now(),display_name:'Wykresy QA',level:'matura_podstawowa'});
    const student=await login(pupil.student.email,pupil.temporary_password),board=(await api('/api/boards',{owner_id:pupil.student.id,title:'Wiele funkcji i zaznaczanie'})).board,route='/api/boards/'+board.id;
    const put=async object=>(await api(route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object})).change;
    const pen=await put({type:'pen',x:2600,y:300,points:[0,0,10,10,20,20],color:'#202631',stroke:3});
    const diagonal=await put({type:'line',x:2620,y:380,points:[0,0,60,-60],color:'#202631',stroke:2});
    const graph=await put({type:'diagram',shape:'axes',x:3108,y:280,width:448,height:392,color:'#202631',stroke:2,expression:'x^2',functionName:'f',functionRefs:{}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const screen=(page,x,y)=>page.evaluate(({x,y})=>{const stage=Konva.stages[0],rect=stage.container().getBoundingClientRect();return{x:rect.left+stage.x()+x*stage.scaleX(),y:rect.top+stage.y()+y*stage.scaleY()};},{x,y});
    const selected=page=>page.evaluate(()=>Konva.stages[0].findOne('Transformer').nodes().map(node=>node.id()));
    const saved=async()=>new Map((await api(route)).changes.filter(row=>row.object).map(row=>[row.id,row.object]));
    async function open(session){const context=await browser.newContext({viewport:{width:1600,height:1200}});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/tablica.html?board='+board.id);await idle(page);return page;}
    try{
        const t=await open(teacher),s=await open(student);await t.locator('#fitBoard').click();await frame(t);
        const actions=await t.locator('.board-owner-actions').locator('#copyStudentLink,#newBoard,#showStudentWork').all();assert.equal(actions.length,3);
        await t.locator('[data-tool="select"]').click();
        const polygon=[[2590,280],[2645,280],[2645,345],[2590,345],[2590,280]],points=[];for(const [x,y] of polygon)points.push(await screen(t,x,y));
        await t.mouse.move(points[0].x,points[0].y);await t.mouse.down({button:'right'});for(const point of points.slice(1))await t.mouse.move(point.x,point.y,{steps:10});await t.mouse.up({button:'right'});await frame(t);
        assert.deepEqual(await selected(t),[pen.id]);
        const a=await screen(t,2610,310),b=await screen(t,2638,338);await t.mouse.move(a.x,a.y);await t.mouse.down();await t.mouse.move(b.x,b.y,{steps:8});await t.mouse.up();await idle(t);
        let current=await saved();assert.equal(current.get(pen.id).x,2628);assert.deepEqual(current.get(diagonal.id),diagonal.object);
        await t.locator('#undoBoard').click();await idle(t);
        await t.mouse.move(points[0].x,points[0].y);await t.mouse.down();await t.mouse.move(points[2].x,points[2].y,{steps:10});await t.mouse.up();await frame(t);
        assert.deepEqual(new Set(await selected(t)),new Set([pen.id,diagonal.id]));
        await t.locator('[data-tool="line"]').click();
        for(const [from,to,axis] of [[[2800,470],[2930,490],'horizontal'],[[2800,550],[2820,630],'vertical']]){
            const start=await screen(t,...from),end=await screen(t,...to);await t.keyboard.down('Shift');await t.mouse.move(start.x,start.y);await t.mouse.down();await t.mouse.move(end.x,end.y,{steps:10});await t.mouse.up();await t.keyboard.up('Shift');await idle(t);
            const line=[...(await saved()).values()].filter(value=>value.type==='line').at(-1);assert.equal(line.points[axis==='horizontal'?3:2],0);
        }
        await t.locator('[data-tool="hand"]').click();
        const edit=async()=>{const p=await screen(t,graph.object.x+230,graph.object.y+180);await t.mouse.dblclick(p.x,p.y);await t.locator('#graphEditor').waitFor();};
        await edit();assert.equal(await t.locator('#graphFunctionTabs button').count(),1);await t.locator('#addGraphFunction').click();assert.equal(await t.locator('#graphName').inputValue(),'g');
        await t.locator('#graphMode').selectOption('linear');await t.locator('#graphA').fill('-1');await t.locator('#graphB').fill('2');await t.locator('#submitGraph').click();await idle(t);await t.locator('#graphEditor').waitFor({state:'hidden'});
        current=await saved();assert.equal(current.get(graph.id).functions.length,1);assert.equal(current.get(graph.id).expression,'x^2');assert.equal(current.get(graph.id).functions[0].expression,'(-1)*x+(2)');
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('.function-curve').length===2,graph.id);
        await edit();await t.locator('[data-function-index="1"]').click();assert.equal(await t.locator('#graphMode').inputValue(),'linear');assert.equal(await t.locator('#graphA').inputValue(),'-1');await t.locator('#addGraphFunction').click();assert.equal(await t.locator('#graphName').inputValue(),'h');
        await t.locator('#graphExpression').fill('-g(x)');await t.locator('#submitGraph').click();await idle(t);await t.locator('#graphEditor').waitFor({state:'hidden'});
        current=await saved();assert.deepEqual(current.get(graph.id).functions[1].functionRefs,{g:graph.id});
        await t.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('.graph-formula').length===3,graph.id);
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('.function-curve').length===3,graph.id);
        await t.locator('#undoBoard').click();await idle(t);assert.equal((await saved()).get(graph.id).functions.length,1);await t.locator('#redoBoard').click();await idle(t);assert.equal((await saved()).get(graph.id).functions.length,2);
        await edit();await t.screenshot({path:path.join(out,'whiteboard-multiple-functions.png'),scale:'css'});await t.locator('[data-cancel-editor="graph"]').click();
        const download=t.waitForEvent('download');await t.locator('#exportPdf').click();await (await download).saveAs('/private/tmp/whiteboard-multigraph.pdf');assert.equal(fs.readFileSync('/private/tmp/whiteboard-multigraph.pdf').subarray(0,5).toString(),'%PDF-');
        await t.reload();await idle(t);await t.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('.function-curve').length===3,graph.id);
        await t.locator('#toggleExtras').click();await t.locator('#showSheets').click();assert.equal(await t.locator('#sheetSource [role="tab"]').count(),4);await t.locator('#sheetPage[data-ready="true"]').waitFor();
        await t.locator('[data-sheet-source="wzory_eo.pdf"]').click();await t.locator('#sheetPage[data-ready="true"]').waitFor();assert.equal(await t.locator('[data-sheet-source="wzory_eo.pdf"]').getAttribute('aria-selected'),'true');
        await t.locator('[data-sheet-source="wzory_fizykochemiczne_EM2023.pdf"]').click();await t.locator('[data-sheet-source="wzory_spoza_tablic_mp.pdf"]').click();await t.locator('#sheetPage[data-ready="true"]').waitFor();
        await t.screenshot({path:path.join(out,'whiteboard-formula-sheet-tabs.png'),scale:'css'});await t.locator('[data-close="sheetDialog"]').click();
        await t.setViewportSize({width:390,height:844});await frame(t);assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        const boxes=await t.locator('.board-owner-actions button:visible').evaluateAll(items=>items.map(item=>{const r=item.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};}));
        for(let i=1;i<boxes.length;i++)assert.ok(boxes[i].x>=boxes[i-1].x+boxes[i-1].width);
        await t.locator('#moreToolsToggle').click();assert.equal(await t.locator('.stroke-slider > span').textContent(),'Rozmiar narzędzia');await t.locator('#toggleExtras').click();await t.locator('#showSheets').click();await t.locator('#sheetPage[data-ready="true"]').waitFor();
        assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await t.screenshot({path:path.join(out,'whiteboard-formula-tabs-mobile.png'),scale:'css'});await t.locator('[data-close="sheetDialog"]').click();
        await t.locator('#boardLibraryButton').click();await t.locator('#boardLibraryStudentName').filter({hasText:'Kalendarz'}).waitFor();
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,lassoPrecise:true,lassoMoveUndo:true,rectangularSelectionUnchanged:true,shiftLineBothDirections:true,multipleFunctionsSameAxes:true,localFunctionReferences:true,editingPresets:true,collaborative:true,undoRedo:true,pdf:true,reload:true,sheetTabs:true,mobile:true,calendar:true,errors},null,2));
    }catch(error){const page=contexts[0]?.pages()[0];if(page){console.error(await page.evaluate(()=>({toast:document.querySelector('#boardToast').textContent,error:document.querySelector('#graphError').textContent,pending:document.querySelector('#boardApp').dataset.pending})));await page.screenshot({path:path.join(out,'whiteboard-tools-debug.png'),scale:'css'});}throw error;
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
