// Disposable localhost boards only. No production data is used.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(r.ok);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body,method=body?'POST':'GET'){
        const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;
    }
    const previous=(await api('/api/boards',{owner_id:student.user.id,title:'Poprzednie zajęcia'})).board;
    const homework='Lekcja 11: zadania 4, 6 i 7.\nPrześlij rozwiązania na Discordzie.';
    await api('/api/boards/'+previous.id+'/homework',{homework,expected_version:0},'PATCH');
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Podgląd: przesyłanie i cofanie'})).board,route='/api/boards/'+board.id;
    const link=(await api('/api/boards/students/'+student.user.id+'/access-link',{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    const count=page=>page.evaluate(()=>Konva.stages[0].find('Group').filter(n=>n.getAttr('boardType')==='pen').length);
    async function open(account,fragment=''){
        const context=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(context);
        if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
        await page.goto(base+'/tablica.html?board='+board.id+fragment);await idle(page);await page.locator('#previousHomeworkNotice').waitFor();return page;
    }
    async function drop(page){
        const image=fs.readFileSync('zadania/kurs/mp/lekcja_11/1.webp').toString('base64');
        await page.evaluate(image=>{const data=new DataTransfer();data.items.add(new File([Uint8Array.from(atob(image),c=>c.charCodeAt(0))],'zadanie.webp',{type:'image/webp'}));const canvas=document.querySelector('#boardCanvas'),box=canvas.getBoundingClientRect();canvas.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data,clientX:box.left+600,clientY:box.top+300}));},image);
    }
    try{
        const page=await open(teacher),guest=await open(null,'#access='+link);
        assert.equal(await page.locator('#previousHomeworkText').innerText(),homework);assert.equal(await guest.locator('#previousHomeworkText').innerText(),homework);
        assert.equal(await guest.locator('#homeworkDialog').isVisible(),false);await guest.locator('#dismissPreviousHomework').click();await guest.locator('#showHomework').click();assert.equal(await guest.locator('#previousHomeworkReadout').innerText(),homework);await guest.locator('#closeHomework').click();
        await page.locator('#dismissPreviousHomework').click();await page.locator('[data-tool="pen"]').click();
        const box=await page.locator('#boardCanvas').boundingBox();
        await page.mouse.move(500,box.y+300);await page.mouse.down();await page.mouse.move(560,box.y+340,{steps:10});await page.mouse.move(620,box.y-20,{steps:10});await page.mouse.move(800,box.y+400,{steps:8});await page.mouse.up();await idle(page);
        assert.equal(await count(page),1);const stroke=(await api(route)).changes.find(c=>c.object?.type==='pen').object;
        const bottom=Math.max(...stroke.points.filter((_,i)=>i%2));assert.ok(bottom<100,'Reentering the canvas must not extend the saved stroke.');
        await page.evaluate(()=>{const canvas=document.querySelector('#boardCanvas .konvajs-content'),r=canvas.getBoundingClientRect(),send=(type,x,y)=>canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,button:0,buttons:1,pointerId:77,pointerType:'pen',pressure:.5,clientX:r.left+x,clientY:r.top+y}));send('pointerdown',700,280);send('pointermove',760,320);send('pointercancel',0,0);});
        await idle(page);assert.equal(await count(page),2,'Pointer cancellation must retain the partial stroke.');
        await delay(550);for(let i=0;i<10;i++)await page.mouse.click(250+i*45,box.y+430);await idle(page);assert.equal(await count(page),12);
        await page.route('**/objects',async route=>{const response=await route.fetch();await delay(500);await route.fulfill({response});});
        await page.bringToFront();await page.keyboard.down('Control');await page.keyboard.down('z');await delay(650);const remaining=await count(page);assert.ok(remaining>=8&&remaining<=9,JSON.stringify({remaining,state:await page.evaluate(()=>({hidden:document.hidden,active:document.activeElement?.outerHTML.slice(0,200),pending:document.querySelector('#boardApp').dataset.pending,libraryHidden:document.querySelector('#boardLibrary').hidden,pickerHidden:document.querySelector('#boardPickerMenu').hidden}))}));
        await page.keyboard.up('z');await page.keyboard.up('Control');await delay(250);assert.equal(await count(page),remaining);await idle(page);await page.unroute('**/objects');
        await page.locator('#redoBoard').click();await idle(page);assert.equal(await count(page),remaining+1);
        for(const [role,p] of [['teacher',page],['student-link',guest]]){
            let headers;await p.route('**/images',async route=>{headers=route.request().headers();const response=await route.fetch();await delay(900);await route.fulfill({response});});
            await drop(p);await p.locator('#imageUploadProgress').waitFor();await p.locator('#imageUploadProgress output').filter({hasText:'100%'}).waitFor();
            assert.equal(await p.locator('#imageUploadProgress progress').getAttribute('value'),'100');
            await p.screenshot({path:out+'/whiteboard-upload-'+role+'.png',scale:'css'});await idle(p);await p.locator('#imageUploadProgress').waitFor({state:'hidden'});
            if(role==='student-link'){assert.equal(headers['x-board-access'],link);assert.equal(headers.authorization,undefined);}else assert.ok(headers.authorization);
            await p.unroute('**/images');
        }
        await guest.setViewportSize({width:390,height:844});await guest.reload();await guest.locator('#previousHomeworkNotice').waitFor();
        assert.equal(await guest.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await guest.screenshot({path:out+'/whiteboard-previous-homework-mobile.png',scale:'css'});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,previousHomework:true,studentLink:true,boundaryExit:true,cancelPreservesInk:true,heldUndo200ms:true,slowConnection:true,uploadPercent:true,mobile:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
