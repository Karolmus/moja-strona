// Disposable localhost accounts and boards only.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){return fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})}).then(r=>r.json());}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');assert.ok(teacher.token&&student.token);
    async function api(route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Zdjęcia w punkcie upuszczenia i ctg'})).board,route='/api/boards/'+board.id;
    for(const [expression,x] of [['cot(x)',3000],['cot(x)+1',3550]])await api(route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'diagram',shape:'axes',x,y:280,width:448,height:280,color:'#202631',stroke:2,xStep:.25,yStep:1,xUnit:'pi',expression,functionName:'f',functionRefs:{}}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[];
    await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','true');localStorage.setItem('dsBoardTheme','light');},{token:teacher.token,email:teacher.user.email});
    const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));
    const idle=()=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    try{
        await page.goto(base+'/tablica.html?board='+board.id);await idle();
        await page.waitForFunction(()=>Konva.stages[0]?.find('.graph-formula').length===2);
        const labels=await page.evaluate(()=>Konva.stages[0].find('.graph-formula').map(n=>n.getAttr('themeTex')));
        for(const tex of labels){assert.match(tex,/\\operatorname\{ctg\}/);assert.doesNotMatch(tex,/\\cot\b/);}
        await page.locator('[data-trig="cot"]').click();await idle();await page.locator('#graphEditor').waitFor();
        assert.equal(await page.locator('#graphMode option:checked').textContent(),'Kotangens');
        await page.waitForFunction(()=>document.querySelector('#graphPresetExpression svg')&&document.querySelector('#graphPreview svg'));
        await page.locator('#graphMode').selectOption('custom');assert.match(await page.locator('#graphExpression').inputValue(),/ctg\(/);
        assert.doesNotMatch(await page.locator('#graphExpression').inputValue(),/\bcot\(/);
        await page.screenshot({path:out+'/whiteboard-ctg-editor.png',scale:'css'});await page.locator('[data-cancel-editor="graph"]').click();
        await page.route('**/api/boards/*/images',async request=>{const response=await request.fetch();await new Promise(r=>setTimeout(r,250));await request.fulfill({response});});
        const checks=[];
        for(const scale of [1,2,.5]){
            await page.locator('#zoomValue').click();
            await page.evaluate(scale=>{const stage=Konva.stages[0],r=stage.container().getBoundingClientRect();stage.container().querySelector('.konvajs-content').dispatchEvent(new WheelEvent('wheel',{clientX:r.left+720,clientY:r.top+450,ctrlKey:true,deltaY:-Math.log(scale)/.005,bubbles:true,cancelable:true}));},scale);await frame();
            assert.ok(Math.abs(await page.evaluate(()=>Konva.stages[0].scaleX())-scale)<1e-8);
            const previous=new Set((await api(route)).changes.filter(r=>r.object?.type==='image').map(r=>r.id));
            const upload=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith(route+'/images'));
            const at=await page.evaluate(async index=>{
                const stage=Konva.stages[0],r=stage.container().getBoundingClientRect(),canvas=document.createElement('canvas');canvas.width=320;canvas.height=160;
                const c=canvas.getContext('2d');c.fillStyle='#e7f2fa';c.fillRect(0,0,320,160);c.fillStyle='#202631';c.font='28px Arial';c.fillText('Zdjęcie '+index,30,85);
                const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png')),data=new DataTransfer();data.items.add(new File([blob],'drop-'+index+'.png',{type:'image/png'}));
                const event=new DragEvent('drop',{clientX:r.left+420,clientY:r.top+430,dataTransfer:data,bubbles:true,cancelable:true}),round=n=>Math.round(n*100)/100;
                const x=(event.clientX-r.left)*stage.width()/r.width,y=(event.clientY-r.top)*stage.height()/r.height,point={x:round((x-stage.x())/stage.scaleX()),y:Math.max(0,round((y-stage.y())/stage.scaleY()))};
                stage.container().dispatchEvent(event);return point;
            },scale);
            await upload;
            if(scale===2){await page.mouse.move(800,750);await page.mouse.wheel(120,180);await frame();}
            await idle();
            const inserted=(await api(route)).changes.find(r=>r.object?.type==='image'&&!previous.has(r.id));assert.ok(inserted);
            assert.deepEqual({x:inserted.object.x,y:inserted.object.y},at);assert.equal(inserted.object.width,320);assert.equal(inserted.object.height,160);
            checks.push({scale,at,cameraMovedDuringUpload:scale===2});
        }
        await page.screenshot({path:out+'/whiteboard-drop-position.png',scale:'css'});
        await page.reload();await idle();assert.equal((await api(route)).changes.filter(r=>r.object?.type==='image').length,3);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,dropPositions:checks,ctgLabels:true,ctgEditor:true,reload:true,errors},null,2));
    }catch(error){await page.screenshot({path:out+'/whiteboard-drop-debug.png',scale:'css'});throw error;}
    finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
