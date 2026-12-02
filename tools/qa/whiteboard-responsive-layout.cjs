// Only the isolated localhost preview and disposable boards are used.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){return fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})}).then(r=>r.json());}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');assert.ok(teacher.token&&student.token);
    const api=async(route,body)=>{const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;};
    const fixture='/private/tmp/ds-whiteboard-responsive-layout.json';let board;
    if(fs.existsSync(fixture))({board}=JSON.parse(fs.readFileSync(fixture,'utf8')));
    else{
        board=(await api('/api/boards',{owner_id:student.user.id,title:'Podgląd responsywności tablicy'})).board;
        for(const object of [{type:'diagram',shape:'axes',expression:'x^2-2',functionName:'f',x:3150,y:280,width:448,height:280,xStep:1,yStep:1,color:'#202631',stroke:2},
            {type:'pen',x:3200,y:640,points:[0,0,20,20,40,0,60,20,80,0],color:'#2563eb',stroke:3,smooth:true},
            {type:'text',x:3150,y:220,text:'f(x) = x² - 2',fontSize:24,color:'#202631',stroke:2}])await api('/api/boards/'+board.id+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object});
        fs.writeFileSync(fixture,JSON.stringify({board}));
    }
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),errors=[],reports=[];
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    async function visibleTool(page,selector){if(!await page.locator(selector).isVisible())await page.locator('#moreToolsToggle').click();await page.locator(selector).click();await frame(page);}
    async function contained(page,selector){const box=await page.locator(selector).boundingBox(),size=page.viewportSize();assert.ok(box&&box.width>0&&box.height>0,selector);assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=size.width+1&&box.y+box.height<=size.height+1,selector+' '+JSON.stringify(box));return box;}
    try{
        for(const [role,session] of [['teacher',teacher],['student',student]])for(const [width,height] of [[1440,900],[768,1024],[390,844],[844,390]]){
            const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000,deviceScaleFactor:width<1000?2:1});
            await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:session.token,email:session.user.email});
            const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(25000);
            await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();await page.waitForFunction(()=>Konva.stages[0]?.find('Group').some(n=>n.getAttr('boardType')==='diagram'));await frame(page);
            const workspace=await contained(page,'#workspace'),toolbar=await contained(page,'.board-toolbar');assert.ok(workspace.height>=150);
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390||height===390){assert.ok(toolbar.height<=80);await page.locator('#moreToolsToggle').click();await contained(page,'.board-toolbar');}
            const extras=await contained(page,'#drawingTools');
            const ids=role==='teacher'?['showSheets','insertCalculator','showLessons','insertPhonePhoto','insertDocument']:['insertCalculator','insertPhonePhoto','insertDocument'];
            for(const id of ids){await page.locator('#'+id).scrollIntoViewIfNeeded();await contained(page,'#'+id);}
            await page.screenshot({path:`${out}/whiteboard-responsive-${role}-${width}x${height}.png`,scale:'css'});
            if(await page.locator('#moreToolsToggle').isVisible()&&await page.locator('#moreToolsToggle').getAttribute('aria-expanded')==='true')await page.locator('#moreToolsToggle').click();
            if(width<1000){
                await visibleTool(page,'[data-tool="hand"]');
                const zoom=await page.evaluate(async()=>{
                    const stage=Konva.stages[0],content=stage.container().querySelector('.konvajs-content'),rect=content.getBoundingClientRect(),initial=stage.scaleX();
                    const send=(type,id,x)=>content.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',isPrimary:id===11,button:0,buttons:type==='pointerup'?0:1,bubbles:true,cancelable:true,clientX:rect.left+x,clientY:rect.top+stage.height()*.6}));
                    send('pointerdown',11,100);send('pointerdown',12,200);send('pointermove',12,230);send('pointermove',12,260);send('pointermove',12,280);
                    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));const next=stage.scaleX();send('pointerup',12,280);send('pointerup',11,100);return{initial,next};
                });
                assert.ok(zoom.next>zoom.initial*1.5,JSON.stringify(zoom));
            }
            if(role==='teacher'){
                await visibleTool(page,'#toggleGeometry');await contained(page,'#geometryToolbar');
                await page.locator('[data-polynomial="linear"]').scrollIntoViewIfNeeded();await page.locator('[data-polynomial="linear"]').click();await page.locator('#graphEditor').waitFor();await frame(page);const editor=await contained(page,'#graphEditor');assert.ok(editor.height>=140);await page.locator('#submitGraph').scrollIntoViewIfNeeded();await contained(page,'#submitGraph');
                await page.locator('[data-cancel-editor="graph"]').click();
            }
            reports.push({role,viewport:`${width}x${height}`,workspaceHeight:workspace.height,toolbarHeight:toolbar.height,extrasHeight:extras.height});await context.close();
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({reports,errors},null,2));
    }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
