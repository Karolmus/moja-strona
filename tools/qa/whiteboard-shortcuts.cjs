// Uses a newly created localhost test student and board only.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-teacher@example.test',password:'local-preview-password'})}).then(r=>r.json());assert.ok(login.token);
    const api=async(url,data)=>{const r=await fetch(base+url,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+login.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const body=await r.json();assert.ok(r.ok,JSON.stringify(body));return body;};
    const pupil=(await api('/api/admin/students',{email:'shortcuts-'+Date.now(),display_name:'Skróty i wykresy QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const board=(await api('/api/boards',{title:'Skróty i niezależne funkcje',owner_id:pupil.id})).board,route='/api/boards/'+board.id;
    const saved=async()=>(await api(route)).changes.filter(c=>!c.deleted);
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2}),errors=[];
    try{
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:login.token,email:login.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/tablica.html?board='+board.id);await idle(page);
        const press=async key=>{await page.locator('#boardCanvas').focus();await page.keyboard.press(key);};
        for(const [key,tool] of [['d','hand'],['w','pen'],['z','line']]){await press(key);assert.equal(await page.locator(`[data-tool="${tool}"]`).getAttribute('aria-pressed'),'true');assert.equal(await page.locator(`[data-tool="${tool}"]`).getAttribute('data-shortcut'),key);}
        await press('s');assert.equal(await page.locator('[data-line-style="dashed"]').getAttribute('aria-pressed'),'true');
        await page.mouse.move(130,330);await page.mouse.down();await page.mouse.move(400,380,{steps:8});await page.mouse.up();await idle(page);
        assert.ok((await saved()).some(c=>c.object.type==='line'&&c.object.lineStyle==='dashed'));
        await press('z');assert.equal(await page.locator('[data-line-style="solid"]').getAttribute('aria-pressed'),'true');
        await page.mouse.move(130,430);await page.mouse.down();await page.mouse.move(400,470,{steps:8});await page.mouse.up();await idle(page);
        await press('Control+z');await idle(page);assert.equal((await saved()).filter(c=>c.object.type==='line').length,1);await press('Control+y');await idle(page);
        await press('b');assert.equal(await page.locator('#geometryToolbar').isVisible(),true);await press('b');assert.equal(await page.locator('#geometryToolbar').isVisible(),false);
        await press('b');assert.equal(await page.locator('#solidDimensions').count(),0);
        for(const shape of ['cylinder','cone','sphere'])assert.equal(await page.locator(`[data-tool="diagram:${shape}:dimensions"]`).count(),1);
        await page.locator('[data-tool="diagram:cone:dimensions"]').click();await press('b');
        await page.mouse.move(600,320);await page.mouse.down();await page.mouse.move(750,520,{steps:8});await page.mouse.up();await idle(page);
        assert.ok((await saved()).some(c=>c.object.shape==='cone'&&c.object.dimensions===true));
        const addBlank=async()=>{if(!await page.locator('#geometryToolbar').isVisible())await press('b');await page.locator('[data-tool="diagram:axes"]').click();if(await page.locator('#geometryToolbar').isVisible())await press('b');await idle(page);await page.locator('#editGraph').click();await page.locator('#graphEditor').waitFor();assert.equal(await page.locator('#graphName').inputValue(),'f');};
        await addBlank();await page.locator('#graphExpression').fill('x^2');await page.locator('#submitGraph').click();await idle(page);
        const source=(await saved()).find(c=>c.object.shape==='axes');
        await addBlank();await page.locator('#graphName').fill('g');await page.locator('#graphExpression').fill('-f(x)');await page.locator('#submitGraph').click();await idle(page);
        const derived=(await saved()).find(c=>c.object.functionName==='g');assert.equal(derived.object.functionRefs.f,source.id);
        for(let i=0;i<10;i++){
            await press('b');await page.locator('[data-polynomial="linear"]').click();await idle(page);
            assert.equal(await page.locator('#graphName').inputValue(),'f');await page.locator('#graphB').fill(String(i));await page.locator('#submitGraph').click();await idle(page);
        }
        const graphs=(await saved()).filter(c=>c.object.shape==='axes');assert.equal(graphs.length,12);assert.equal(graphs.filter(c=>c.object.functionName==='f').length,11);
        const evaluate=async()=>{const all=await saved();return page.evaluate(({all,key})=>{const graphs=new Map(all.map(c=>[c.id,c.object])),value=graphs.get(key);return DeltaSigmaGraph.compile(value.expression,DSWhiteboardModel.graphDefinitions(graphs,key,value),'g').at(3);},{all,key:derived.id});};
        assert.equal(await evaluate(),-9);
        await api(route+'/objects',{id:source.id,op_id:crypto.randomUUID(),expected_version:source.version,object:{...source.object,expression:'2*x+1'}});
        await page.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.findOne('.function-curve'),derived.id);assert.equal(await evaluate(),-7);
        await page.reload();await page.waitForFunction(()=>Konva.stages[0].find('.function-curve').length===12);await idle(page);
        const mobileContext=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,hasTouch:true});
        await mobileContext.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:login.token,email:login.user.email});
        const mobile=await mobileContext.newPage();mobile.on('pageerror',e=>errors.push(e.message));await mobile.goto(base+'/tablica.html?board='+board.id);await idle(mobile);
        await mobile.locator('#boardCanvas').focus();await mobile.keyboard.press('b');assert.equal(await mobile.locator('#geometryToolbar').isVisible(),true);
        await mobile.waitForFunction(()=>Konva.stages[0].width()===390);await mobile.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await mobile.screenshot({path:path.join(output,'whiteboard-shortcuts-solids-mobile-20261128.png')});await mobileContext.close();
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,shortcuts:true,undoPreserved:true,annotatedSolids:true,independentGraphs:12,stableSourceReference:true,reloaded:true,mobile:true,errors},null,2));
    }finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
