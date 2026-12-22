// Local test accounts and disposable boards only.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Panel i współdzielony kalkulator'})).board,path='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(()=>window.Konva?.stages[0]&&document.querySelector('#boardSelect').value);await idle(page);return page;
    }
    try{
        const t=await open(teacher),s=await open(student);await t.bringToFront();
        await t.locator('#toggleGeometry').click();await t.locator('[data-tool="diagram:triangle"]').click();await t.locator('#toggleGeometry').click();
        let release,started;const gate=new Promise(resolve=>{release=resolve;}),waiting=new Promise(resolve=>{started=resolve;});
        await t.route(base+path+'/objects',async route=>{started();await gate;await route.continue();});
        try{
            const box=await t.locator('#boardCanvas').boundingBox();await t.mouse.move(600,box.y+310);await t.mouse.down();await t.mouse.move(800,box.y+460,{steps:10});await t.mouse.up();await waiting;
            await t.waitForFunction(()=>Konva.stages[0].findOne('Transformer').nodes().length===1&&Konva.stages[0].find('.vertex-handle').length===3);
        }finally{release();}
        await idle(t);await t.unroute(base+path+'/objects');
        const count=(await api(path)).changes.length,box=await t.locator('#boardCanvas').boundingBox();await t.mouse.click(1000,box.y+480);
        assert.equal(await t.locator('[data-tool="select"]').getAttribute('aria-pressed'),'true');assert.equal((await api(path)).changes.length,count);
        assert.equal(await t.evaluate(()=>Konva.stages[0].findOne('Transformer').nodes().length),1);
        await t.locator('[data-tool="pen"]').click();assert.equal(await t.evaluate(()=>Konva.stages[0].findOne('Transformer').nodes().length),0);
        await t.locator('#customizeToolbar').click();const laser=t.locator('.toolbar-setting-row[data-item="laser"]');await laser.locator('input').uncheck();
        await t.locator('.toolbar-setting-row[data-item="insertCalculator"] select').selectOption('primary');
        await t.locator('.toolbar-setting-row[data-item="insertCalculator"] [aria-label^="Wyżej"]').click();
        await t.screenshot({path:out+'/whiteboard-toolbar-settings-desktop.png',scale:'css'});await t.locator('#closeToolbarSettings').click();
        assert.equal(await t.locator('.primary-tools #insertCalculator').count(),1);assert.equal(await t.locator('[data-tool="laser"]').isVisible(),false);
        await t.reload();await idle(t);assert.equal(await t.locator('.primary-tools #insertCalculator').count(),1);assert.equal(await t.locator('[data-tool="laser"]').isVisible(),false);
        await s.locator('#customizeToolbar').click();assert.equal(await s.locator('.toolbar-setting-row[data-item="showLessons"]').count(),0);assert.equal(await s.locator('.toolbar-setting-row[data-item="text"]').count(),0);await s.locator('#closeToolbarSettings').click();
        await t.locator('#customizeToolbar').click();await t.setViewportSize({width:390,height:844});
        assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await t.screenshot({path:out+'/whiteboard-toolbar-settings-mobile.png',scale:'css'});
        await t.locator('#resetToolbar').click();await t.locator('#closeToolbarSettings').click();await t.setViewportSize({width:1440,height:1000});
        await t.locator('#insertCalculator').click();await idle(t);const calc=t.locator('.shared-calculator'),peer=s.locator('.shared-calculator');await peer.waitFor();
        const record=(await api(path)).changes.find(change=>change.object?.type==='calculator');let conflicts=0;
        for(const page of [t,s])page.on('response',response=>{if(response.url()===base+path+'/objects'&&response.status()===409)conflicts++;});
        async function simultaneous(editTeacher,editStudent){
            let unlock;const blocked=new Promise(resolve=>{unlock=resolve;}),received=[];
            for(const page of [t,s])await page.route(base+path+'/objects',async route=>{
                if(route.request().postDataJSON().id===record.id&&received.length<2){received.push(route.request().postDataJSON());if(received.length===2)unlock();await blocked;}
                await route.continue();
            });
            try{
                await Promise.all([editTeacher(),editStudent()]);
                await Promise.race([blocked,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Both calculator writes must arrive')),10000))]);
                assert.equal(received[0].expected_version,received[1].expected_version);
                await idle(t);await idle(s);
            }finally{unlock();for(const page of [t,s])await page.unroute(base+path+'/objects');}
        }
        await simultaneous(()=>calc.locator('.calculator-input').fill('3+4'),()=>peer.locator('.calculator-input').fill('9+1'));
        assert.ok(conflicts>0);const expression=(await api(path)).changes.find(change=>change.id===record.id).object.expression;
        for(const widget of [calc,peer])await widget.locator('.calculator-input').evaluate((input,expected)=>new Promise(resolve=>{const check=()=>input.value===expected?resolve():setTimeout(check,20);check();}),expression);
        await calc.locator('[aria-label="Wybierz funkcję kalkulatora"]').click();await calc.locator('.calculator-menu button').filter({hasText:/^Symbol Newtona$/}).click();await idle(t);await peer.locator('[data-parameter="n"]').waitFor();
        await simultaneous(()=>calc.locator('[data-parameter="n"]').fill('200'),()=>peer.locator('[data-parameter="k"]').fill('100'));
        const saved=(await api(path)).changes.find(change=>change.id===record.id).object;assert.deepEqual(saved.params,{n:'200',k:'100'});
        await calc.locator('.calculator-advanced button[type="submit"]').click();await calc.locator('.calculator-advanced output img').waitFor();await idle(t);await peer.locator('.calculator-advanced output img').waitFor();
        for(const widget of [calc,peer]){
            const layout=await widget.evaluate(element=>{const box=element.getBoundingClientRect(),output=element.querySelector('.calculator-advanced output'),rect=output.getBoundingClientRect(),button=element.querySelector('button[type="submit"]').getBoundingClientRect();return {inside:rect.left>=box.left&&rect.right<=box.right&&rect.top>=box.top&&rect.bottom<=box.bottom&&button.bottom<=box.bottom,scroll:getComputedStyle(output).overflow};});
            assert.equal(layout.inside,true,JSON.stringify(layout));assert.equal(layout.scroll,'auto');
        }
        await calc.screenshot({path:out+'/whiteboard-calculator-shared-contained.png',scale:'css'});
        await calc.locator('[aria-label="Wybierz funkcję kalkulatora"]').click();await calc.locator('.calculator-menu button').filter({hasText:/^Podstawowy$/}).click();
        await calc.locator('.calculator-input').fill('1+'.repeat(12)+'1');await calc.locator('[data-calculator-key="="]').click();await idle(t);
        assert.equal(await calc.locator('.calculator-result').textContent(),'13');await peer.locator('.calculator-result').filter({hasText:/^13$/}).waitFor();
        const clipped=await t.evaluate(id=>{const node=Konva.stages[0].findOne('#'+id).children[0];return node.clipWidth()===248&&node.find('Text').filter(text=>text.width()===212).every(text=>text.wrap()==='none'&&text.height()<=33);},record.id);assert.equal(clipped,true);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({retainedHandles:true,handlesBeforeSave:true,personalLayout:true,reload:true,studentRestrictions:true,mobile:true,concurrentCalculatorRebased:conflicts,parameterMerge:true,containedResults:true,longExpression:true,errors}));
    }catch(error){for(const context of contexts)for(const page of context.pages())console.error(await page.evaluate(()=>({pending:document.querySelector('#boardApp')?.dataset.pending,toast:document.querySelector('#boardToast')?.textContent})));throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
