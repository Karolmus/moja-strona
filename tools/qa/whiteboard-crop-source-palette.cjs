// Disposable localhost accounts and boards only.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password='local-preview-password'){return fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})}).then(r=>r.json());}
async function main(){
    const admin=await login('board-preview@example.test'),tag=crypto.randomUUID().slice(0,8);
    async function api(route,body,session=teacher){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
    const tutor=await api('/api/admin/teachers',{display_name:'Nauczyciel wzorów QA',email:'wzory-'+tag},admin),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api('/api/admin/students',{display_name:'Uczeń wzorów QA',email:'wzory-uczen-'+tag});
    const board=(await api('/api/boards',{owner_id:pupil.student.id,title:'Źródła wzorów i paleta'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[];
    await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');localStorage.setItem('dsBoardTheme','light');},{token:teacher.token,email:teacher.user.email});
    const page=await context.newPage();page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));const idle=()=>page.locator('#boardApp[data-pending="false"]').waitFor();
    try{
        await page.goto(base+'/tablica.html?board='+board.id);await idle();
        assert.deepEqual(await page.locator('.quick-color').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Czarny','Niebieski','Czerwony','Zielony','Żółty']);
        const rainbow=await page.locator('#currentColor').evaluate(e=>getComputedStyle(e).backgroundImage);assert.ok(rainbow.includes('conic-gradient'));
        await page.locator('.quick-color[data-color="#c79c08"]').click();await page.locator('#colorToggle').click();await page.locator('#colorPalette [data-color="#702fa0"]').click();
        assert.equal(await page.locator('#currentColor').evaluate(e=>getComputedStyle(e).backgroundImage),rainbow);assert.equal(await page.locator('#colorPalette').isVisible(),false);
        assert.equal(await page.evaluate(()=>{
            const original=document.createElement('canvas');original.width=100;original.height=80;const c=original.getContext('2d');c.fillStyle='#13579b';c.fillRect(0,0,100,80);c.fillStyle='#dc2626';c.fillRect(30,20,20,20);
            const crop={x:20,y:10,width:60,height:50},result=DSWhiteboardMaterials.sourceCrop(original,crop,'Tablice CKE - matura',3),a=c.getImageData(20,10,60,50).data,b=result.getContext('2d').getImageData((result.width-60)/2,result.height-50,60,50).data;return a.every((v,i)=>v===b[i]);
        }),true);
        await page.evaluate(()=>{const original=CanvasRenderingContext2D.prototype.fillText;window.qaSourceLabels=[];CanvasRenderingContext2D.prototype.fillText=function(text,...args){if(window.qaCaptureSource)window.qaSourceLabels.push(String(text));return original.call(this,text,...args);};});
        const reports=[];
        for(const [file,number] of [['wzory_matura.pdf',1],['wzory_eo.pdf',1],['wzory_spoza_tablic_mp.pdf',1],['wzory_fizykochemiczne_EM2023.pdf',4]]){
            await page.locator('#showSheets').click();await page.locator(`[data-sheet-source="${file}"]`).click();await page.locator('#sheetPage[data-ready="true"]').waitFor();
            const title=(await page.locator(`[data-sheet-source="${file}"]`).textContent()).trim();
            if(number!==1){await page.locator('#sheetPageNumber').fill(String(number));await page.locator('#sheetPageNumber').dispatchEvent('change');}
            const target=page.locator(`#sheetPages [data-page="${number}"][data-ready="true"] canvas`);await target.waitFor();await page.locator('#sheetCrop').click();
            const rect=await target.boundingBox();await page.mouse.move(rect.x+rect.width*.12,rect.y+100);await page.mouse.down();await page.mouse.move(rect.x+rect.width*.67,rect.y+230,{steps:10});await page.mouse.up();
            await page.evaluate(()=>{window.qaSourceLabels=[];window.qaCaptureSource=true;});await page.locator('#cutFormula:not(:disabled)').click();await page.locator('#sheetDialog').waitFor({state:'hidden'});await idle();
            const text=await page.evaluate(()=>{window.qaCaptureSource=false;return window.qaSourceLabels.join(' ');});assert.ok(text.includes(title));assert.ok(text.includes('str. '+number));reports.push({file,page:number,label:text});
            if(reports.length===1){await page.locator('#boardImages img').first().waitFor();await page.screenshot({path:out+'/whiteboard-formula-source.png',scale:'css'});}
        }
        assert.equal((await api('/api/boards/'+board.id)).changes.filter(r=>r.object?.type==='image').length,4);
        await page.setViewportSize({width:390,height:844});await page.locator('#moreToolsToggle').click();assert.equal(await page.locator('.quick-color:visible').count(),5);await page.locator('#colorToggle').click();assert.equal(await page.locator('#colorPalette').isVisible(),true);await page.screenshot({path:out+'/whiteboard-palette-mobile.png',scale:'css'});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,fiveQuickColors:true,persistentRainbow:true,originalCropPixelsUnchanged:true,sources:reports,mobilePalette:true,errors},null,2));
    }catch(error){console.error(await page.evaluate(()=>({sheet:document.querySelector('#sheetMessage').textContent,toast:document.querySelector('#boardToast').textContent})));await page.screenshot({path:out+'/whiteboard-crop-source-debug.png',scale:'css'});throw error;}
    finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
