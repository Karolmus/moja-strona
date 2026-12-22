// Disposable localhost boards and browser clipboard only. No production data.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Kontrola wklejania i strzałek'})).board,path='/api/boards/'+board.id;
    const link=(await api('/api/boards/students/'+student.user.id+'/access-link',{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const imageCount=async()=>((await api(path)).changes.filter(change=>!change.deleted&&change.object?.type==='image')).length;
    async function open(account,initialHold=false){
        const context=await browser.newContext({viewport:{width:1366,height:900},permissions:['clipboard-read','clipboard-write']});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
        let release,seen;const held=new Promise(resolve=>seen=resolve),gate=new Promise(resolve=>release=resolve);let first=initialHold;
        if(initialHold)await page.route(base+path+'?*',async route=>{if(!first)return route.continue();first=false;const response=await route.fetch();seen();await gate;await route.fulfill({response});});
        await page.goto(base+'/tablica.html?board='+board.id+(account?'':'#access='+link));
        await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);
        if(initialHold)await held;else await idle(page);
        return {page,release};
    }
    async function paste(page,color='#26394b'){
        await page.bringToFront();
        await page.evaluate(async color=>{const canvas=document.createElement('canvas');canvas.width=400;canvas.height=120;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,400,120);ctx.fillStyle=color;ctx.font='32px sans-serif';ctx.fillText('f(x) = 2x + 3',30,70);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);},color);
        await page.keyboard.press(process.platform==='darwin'?'Meta+v':'Control+v');
    }
    async function waitImages(page,count){await page.waitForFunction(count=>document.querySelectorAll('#boardImages img').length===count,count);await idle(page);assert.equal(await imageCount(),count);}
    try{
        const opened=await open(teacher,true),t=opened.page;
        assert.equal(await t.evaluate(()=>document.activeElement?.id),'boardCanvas');
        await paste(t);assert.equal(await imageCount(),0);assert.match(await t.locator('#boardToast').innerText(),/czeka/);
        opened.release();await waitImages(t,1);
        await t.locator('#strokeWidth').focus();await paste(t,'#2563eb');await waitImages(t,2);
        let release,seen;const held=new Promise(resolve=>seen=resolve),gate=new Promise(resolve=>release=resolve);let first=true;
        await t.route('**/objects',async route=>{if(!first)return route.continue();first=false;const response=await route.fetch();seen();await gate;await route.fulfill({response});});
        await t.locator('[data-tool="pen"]').click();const box=await t.locator('#boardCanvas').boundingBox();await t.mouse.click(700,box.y+450);await held;
        await paste(t,'#dc2626');await paste(t,'#15803d');assert.equal(await imageCount(),2);
        release();await waitImages(t,4);await t.unroute('**/objects');await delay(400);assert.equal(await imageCount(),4);
        const s=(await open(null)).page;await paste(s,'#ca8a04');await waitImages(s,5);
        for(const page of [t,s]){
            await page.bringToFront();await page.locator('#boardCanvas').focus();
            await page.evaluate(()=>Konva.stages[0].position({x:-1800,y:-800}));
            for(const [key,axis,delta] of [['ArrowDown','y',-28],['ArrowUp','y',28],['ArrowRight','x',-28],['ArrowLeft','x',28]]){
                const before=await page.evaluate(axis=>Konva.stages[0][axis](),axis);await page.keyboard.press(key);await delay(400);
                const after=await page.evaluate(axis=>Konva.stages[0][axis](),axis);assert.ok(Math.abs(after-before-delta)<1,JSON.stringify({key,before,after,delta}));
            }
            await page.keyboard.down('ArrowDown');
            const samples=await page.evaluate(()=>new Promise(resolve=>{const samples=[],start=performance.now();function tick(time){samples.push(Konva.stages[0].y());if(time-start<300)requestAnimationFrame(tick);else resolve(samples);}requestAnimationFrame(tick);}));
            await page.keyboard.up('ArrowDown');await delay(400);
            assert.ok(samples.length>=8&&new Set(samples).size>=8,JSON.stringify(samples));
            for(let i=1;i<samples.length;i++)assert.ok(samples[i]<samples[i-1]&&samples[i-1]-samples[i]<60,JSON.stringify(samples));
            const settled=await page.evaluate(()=>Konva.stages[0].position());await delay(150);assert.deepEqual(await page.evaluate(()=>Konva.stages[0].position()),settled);
        }
        await t.bringToFront();await t.locator('#boardCanvas').focus();await t.keyboard.press('t');await t.mouse.click(750,box.y+400);await t.waitForFunction(()=>document.activeElement?.id==='boardText'&&!document.querySelector('#textEditor').hasAttribute('aria-busy'));await t.keyboard.type('tekst');
        const before=await t.evaluate(()=>Konva.stages[0].position());await t.keyboard.press('ArrowLeft');assert.deepEqual(await t.evaluate(()=>Konva.stages[0].position()),before);
        await t.keyboard.press('Escape');await t.screenshot({path:out+'/whiteboard-clipboard-arrows.png',scale:'css'});
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({nativeClipboard:true,initialLoading:true,focusedSlider:true,queuedDuringSave:true,multiplePastesExactlyOnce:true,studentLink:true,arrowNavigationBothRoles:true,heldArrows:true,textEditingUnchanged:true,images:await imageCount(),errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
