// Disposable localhost accounts and boards only. Never uses the production database.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body,account=teacher){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const previous=(await api('/api/boards',{owner_id:student.user.id,title:'Postęp lekcji'})).board;
    const tasks=(await api('/api/boards/lessons/tasks?course=mp&lesson=10&section=zadania')).tasks;
    const imported=await api('/api/boards/'+previous.id+'/lessons',{course:'mp',lesson:10,section:'zadania'});
    const seventh=imported.changes.filter(change=>change.object.type==='header')[6].object;
    const note={type:'pen',x:seventh.x,y:seventh.y+150,stroke:3,color:'#202631',points:[0,0,50,20]};
    await api('/api/boards/'+previous.id+'/objects',{id:'progress-note-0001',op_id:'progress-note-op-0001',expected_version:0,object:note});
    const room=(await api('/api/boards',{owner_id:student.user.id,title:'Kontynuacja i praca domowa'})).board,path='/api/boards/'+room.id;
    const link=(await api('/api/boards/students/'+student.user.id+'/access-link',{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function context(account){const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']});contexts.push(context);if(account)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});return context;}
    async function open(account,url){const ctx=await context(account),page=await ctx.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));await page.goto(url);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    try{
        const t=await open(teacher,base+'/tablica.html?board='+room.id);
        await t.locator('#showLessons').click();await t.waitForFunction(file=>document.querySelector('#lessonFrom').value===file,tasks[7].file);
        assert.equal(await t.locator('#lessonNumber').inputValue(),'10');assert.match(await t.locator('#lessonSuggestion').innerText(),/od zadania/);
        assert.equal(await t.locator('#lastLessonTaskLabel').innerText(),'Ostatnie zapiski');
        await t.screenshot({path:out+'/whiteboard-continuation-suggestion.png',scale:'css'});
        await t.locator('#closeLessons').click();
        await pause(1200);assert.equal((await api(path)).board.lesson_clock.seconds,0);
        const s=await open(null,base+'/tablica.html?board='+room.id+'#access='+link);
        await t.waitForFunction(()=>Number(document.querySelector('#participants').dataset.count)===2);
        await pause(1600);assert.ok((await api(path)).board.lesson_clock.seconds>=1);
        await s.locator('#boardLibraryButton').click();await s.locator('#boardLibrary:not([hidden])').waitFor();
        await pause(400);const frozen=(await api(path)).board.lesson_clock.seconds;await pause(1200);assert.equal((await api(path)).board.lesson_clock.seconds,frozen);
        await s.goto(base+'/tablica.html?board='+room.id+'#access='+link);await idle(s);await pause(1200);assert.ok((await api(path)).board.lesson_clock.seconds>frozen);
        await t.bringToFront();await t.clock.setFixedTime(new Date('2026-12-23T12:55:01Z'));
        await t.locator('#homeworkSuggestionNotice:not([hidden])').waitFor();assert.match(await t.locator('#homeworkSuggestionText').innerText(),/Lekcja 10/);
        await t.screenshot({path:out+'/whiteboard-homework-suggestion.png',scale:'css'});
        assert.equal((await api(path)).board.homework,'');await t.locator('#reviewHomeworkSuggestion').click();
        await t.waitForFunction(()=>document.querySelector('#homeworkText').value.includes('Lekcja 10'));
        await t.locator('#homeworkText').fill('Lekcja 10, zadania 1 i 2.');await t.locator('#saveHomework').click();await t.locator('#homeworkDialog').waitFor({state:'hidden'});
        assert.equal((await api(path)).board.homework,'Lekcja 10, zadania 1 i 2.');
        await t.locator('#boardLibraryButton').click();await t.locator('#openPersonalBoard').click();await t.locator('#boardApp[data-personal="true"]').waitFor();await idle(t);
        assert.equal(await t.locator('#currentBoardTitle').innerText(),'Tablica robocza');assert.equal(await t.locator('#boardStopwatch').isVisible(),false);
        assert.equal(await t.locator('#studentList').isVisible(),false);
        const personalId=new URL(t.url()).searchParams.get('board'),personalPath='/api/boards/'+personalId;
        const before=(await api(personalPath)).changes.filter(row=>row.object?.type==='image').length;
        const ctx=await context(teacher),p=await ctx.newPage();p.on('pageerror',error=>errors.push(error.message));p.setDefaultTimeout(20000);
        let release,seen;const gate=new Promise(resolve=>release=resolve),held=new Promise(resolve=>seen=resolve);
        await p.route('**/api/auth/me',async route=>{seen();await gate;await route.continue();});
        await p.goto(base+'/tablica.html?board='+personalId);await held;await p.bringToFront();
        await p.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=400;canvas.height=120;const c=canvas.getContext('2d');c.fillStyle='white';c.fillRect(0,0,400,120);c.fillStyle='black';c.font='30px serif';c.fillText('Pierwsze wklejenie',20,70);const blob=await new Promise(resolve=>canvas.toBlob(resolve));await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);});
        await p.keyboard.press(process.platform==='darwin'?'Meta+v':'Control+v');release();
        await p.waitForFunction(count=>document.querySelectorAll('#boardImages img').length===count,before+1);await idle(p);await pause(500);
        assert.equal((await api(personalPath)).changes.filter(row=>row.object?.type==='image').length,before+1);
        await p.reload();await p.locator('#boardApp[data-personal="true"]').waitFor();await idle(p);
        await p.locator('#insertCalculator').click();await idle(p);const calc=p.locator('.shared-calculator').last();
        for(const [label,params,result] of [
            ['Symbol Newtona',{n:'5',k:'2'},'10'],['Dwumian Newtona (x + b)ⁿ',{b:'2',n:'2'},'x^2'],
            ['Schemat Bernoulliego',{n:'4',k:'2',p:'1/2'},'3/8'],['Procent składany',{capital:'100',p:'10',n:'2'},'121'],
            ['Równanie kwadratowe',{a:'1',b:'-3',c:'2'},'1'],
        ]){
            await calc.locator('[aria-label="Wybierz funkcję kalkulatora"]').click();await calc.locator('.calculator-menu button').filter({hasText:label}).click();
            for(const [name,value] of Object.entries(params))await calc.locator(`[data-parameter="${name}"]`).fill(value);
            await calc.locator('.calculator-keys .equals').click();await calc.locator('.calculator-advanced output img').waitFor();await idle(p);
            const saved=(await api(personalPath)).changes.filter(row=>row.object?.type==='calculator').at(-1).object;
            assert.ok(saved.result.includes(result),JSON.stringify(saved));assert.equal(saved.width,248);assert.equal(saved.height,362);assert.equal(await calc.locator('.calculator-keys button').count(),21);
            assert.equal(await calc.evaluate(node=>{const box=node.getBoundingClientRect();return [...node.querySelectorAll('.calculator-keys button,.calculator-advanced')].every(item=>{const r=item.getBoundingClientRect();return r.left>=box.left-1&&r.right<=box.right+1&&r.bottom<=box.bottom+1;});}),true);
        }
        await p.screenshot({path:out+'/whiteboard-workspace-calculator-desktop.png',scale:'css'});
        await p.setViewportSize({width:390,height:844});await pause(300);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        const bounds=await calc.boundingBox();await p.evaluate(({dx,dy})=>{const stage=Konva.stages[0];stage.position({x:stage.x()+dx,y:stage.y()+dy});},{dx:71-bounds.x,dy:200-bounds.y});await p.locator('#zoomValue').click();
        const mobile=await calc.boundingBox();assert.ok(mobile.x>=0&&mobile.x+mobile.width<=390&&mobile.y>=0&&mobile.y+mobile.height<=844,JSON.stringify(mobile));
        await p.screenshot({path:out+'/whiteboard-workspace-calculator-mobile.png',scale:'css'});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({preview:base+'/tablica.html?board='+room.id,continuationFromTask8:true,homeworkDraftThenExplicitSave:true,sharedPresenceTimer:true,pauseAndResume:true,studentLinkPresence:true,privateWorkspace:true,singlePasteBeforeAuth:true,allAdvancedModesSameHousing:true,mobile:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
