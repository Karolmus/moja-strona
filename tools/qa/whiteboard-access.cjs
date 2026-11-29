// Uses fresh disposable students and their localhost boards. Never prints access tokens.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(r.ok);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test');
    const api=async(account,route,data,expected)=>{const r=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const body=await r.json();assert.equal(r.status,expected||(data?200:200),JSON.stringify(body));return body;};
    const pupil=(await api(teacher,'/api/admin/students',{email:'link-'+Date.now(),display_name:'Stały link QA',password:'local-preview-password',level:'matura_podstawowa'},201)).student;
    const other=(await api(teacher,'/api/admin/students',{email:'foreign-'+Date.now(),display_name:'Inny uczeń QA',password:'local-preview-password',level:'matura_podstawowa'},201)).student;
    let board;
    const foreign=(await api(teacher,'/api/boards',{title:'Cudza tablica',owner_id:other.id},201)).board;
    const student=await login(pupil.email),browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[],requests=[];
    const open=async(account,mobile=false)=>{const c=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},deviceScaleFactor:2,hasTouch:mobile,permissions:['clipboard-read','clipboard-write']});contexts.push(c);if(account)await c.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));return p;};
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html');await t.waitForFunction(id=>[...document.querySelector('#studentSelect').options].some(o=>o.value===String(id)),pupil.id);
        await t.locator('#studentSelect').selectOption(String(pupil.id));await t.waitForFunction(()=>!new URL(location.href).searchParams.has('board'));await idle(t);
        assert.equal(await t.locator('#geometryToolbar').isVisible(),true);
        for(const key of ['w','d','z']){await t.locator('#boardCanvas').focus();await t.keyboard.press(key);assert.equal(await t.locator('#geometryToolbar').isVisible(),true);}
        const solids=await t.locator('.geometry-group').nth(1).locator('[data-tool]').evaluateAll(b=>b.map(e=>e.dataset.tool));assert.ok(solids.indexOf('diagram:plane')<solids.indexOf('diagram:cylinder'));
        assert.notEqual(await t.locator('[data-tool="diagram:cube"] svg').evaluate(n=>n.outerHTML),await t.locator('[data-tool="diagram:cuboid"] svg').evaluate(n=>n.outerHTML));
        assert.equal(await t.getByText('Eksperyment',{exact:true}).count(),0);await t.waitForFunction(()=>document.querySelector('#backToAccount img').naturalWidth>0);
        assert.equal(await t.locator('#studentLinkMenu').isVisible(),false);assert.equal(await t.locator('#copyStudentLink').innerText(),'Kopiuj link ucznia');
        const copy=async()=>{const response=t.waitForResponse(r=>new URL(r.url()).pathname===`/api/boards/students/${pupil.id}/access-link`&&r.request().method()==='POST');await t.locator('#copyStudentLink').click();const value=(await (await response).json()).token;await t.waitForFunction(()=>!document.querySelector('#copyStudentLink').disabled);const text=await t.evaluate(()=>navigator.clipboard.readText());assert.equal(new URLSearchParams(new URL(text).hash.slice(1)).get('access'),value);return text;};
        const url=await copy();assert.ok((await copy())===url,'A second copy must return the same link.');const token=new URLSearchParams(new URL(url).hash.slice(1)).get('access');assert.equal(token.length,43);assert.equal(new URL(url).search,'');
        const guest=await open(null,true);guest.on('request',r=>requests.push({path:new URL(r.url()).pathname,auth:!!r.headers().authorization,scoped:!!r.headers()['x-board-access'],leak:r.url().includes(token)}));
        await guest.goto(url);await guest.locator('#boardLibraryStatus').filter({hasText:'Nie masz jeszcze tablic'}).waitFor();
        assert.equal(await guest.locator('#copyStudentLink').isVisible(),false);
        assert.equal(await guest.locator('#boardLibraryList a').count(),0);
        await t.locator('#newBoard').click();await t.waitForFunction(()=>!!new URL(location.href).searchParams.get('board'));await idle(t);
        board=(await api(teacher,'/api/boards/'+new URL(t.url()).searchParams.get('board')+'/info')).board;assert.equal(board.owner_id,pupil.id);
        await guest.locator(`#boardLibraryList [data-board="${board.id}"]`).waitFor();
        assert.equal(await guest.locator('#boardLibraryList a').count(),1);assert.equal(await guest.evaluate(()=>localStorage.getItem('deltaSigmaAuthToken')),null);
        const denied=await guest.evaluate(async({token,id})=>{const r=await fetch('/api/boards/'+id,{headers:{'X-Board-Access':token}});return r.status;},{token,id:foreign.id});assert.equal(denied,403);
        await guest.locator(`#boardLibraryList [data-board="${board.id}"]`).click();await idle(guest);assert.ok(guest.url().endsWith(new URL(url).hash));
        await t.locator('[data-tool="pen"]').click();await t.mouse.move(180,400);await t.mouse.down();await t.mouse.move(450,460,{steps:12});await t.mouse.up();await idle(t);
        const first=(await api(teacher,'/api/boards/'+board.id)).changes.find(c=>c.object?.type==='pen');await guest.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id),first.id);
        await guest.locator('[data-tool="pen"]').click();await guest.mouse.move(80,350);await guest.mouse.down();await guest.mouse.move(200,390,{steps:10});await guest.mouse.up();await idle(guest);
        assert.equal((await api(student,'/api/boards/'+board.id)).changes.filter(c=>c.object?.type==='pen').length,2);
        await guest.reload();await idle(guest);assert.equal(await guest.locator('#accessGate').isVisible(),false);
        await guest.locator('#boardLibraryButton').click();await guest.locator('#boardLibrary').waitFor();
        await t.locator('#newBoard').click();await idle(t);assert.equal(await t.locator('#geometryToolbar').isVisible(),true);
        await guest.waitForFunction(()=>document.querySelectorAll('#boardLibraryList a').length===2);
        await guest.screenshot({path:path.join(out,'whiteboard-student-permanent-link-20261129.png')});
        const account=await open(student,true);await account.goto(base+'/tablica.html');await account.waitForFunction(()=>document.querySelectorAll('#boardLibraryList a').length===2);
        assert.equal(await account.locator('#copyStudentLink').isVisible(),false);
        await t.locator('#toggleGeometry').click();assert.equal(await t.locator('#geometryToolbar').isVisible(),false);await t.locator('[data-tool="pen"]').click();assert.equal(await t.locator('#geometryToolbar').isVisible(),false);
        await t.locator('#toggleGeometry').click();await t.reload();await idle(t);assert.equal(await t.locator('#geometryToolbar').isVisible(),true);
        await t.locator('#shareBoard').click();await t.locator('#resetStudentLink').waitFor();await t.keyboard.press('Escape');assert.equal(await t.locator('#studentLinkMenu').isVisible(),false);assert.equal(await t.locator('#shareBoard').evaluate(n=>n===document.activeElement),true);
        t.on('dialog',d=>d.accept());await t.locator('#shareBoard').click();await t.locator('#resetStudentLink').click();await t.locator('#boardToast').filter({hasText:'Link ucznia skopiowany.'}).waitFor();await t.waitForFunction(()=>!document.querySelector('#copyStudentLink').disabled);
        await t.waitForFunction(async old=>(await navigator.clipboard.readText())!==old,url);
        const replacement=await t.evaluate(()=>navigator.clipboard.readText());assert.notEqual(replacement,url);await guest.locator('#accessGate').filter({hasText:'nieprawidłowy lub został wyłączony'}).waitFor();
        const fresh=await open(null,true);await fresh.goto(replacement);await fresh.waitForFunction(()=>document.querySelectorAll('#boardLibraryList a').length===2);
        assert.equal(await fresh.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        for(const width of [320,390,650,651,768,900,1000,1280,1440,1920]){
            await t.setViewportSize({width,height:900});await t.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
            const layout=await t.evaluate(()=>{
                const header=document.querySelector('.board-header').getBoundingClientRect(),keys=['backToAccount','studentSelect','copyStudentLink','boardSelect','newBoard','shareBoard','exportPdf','participants'];
                const boxes=keys.map(id=>{const r=document.getElementById(id).getBoundingClientRect();return{id,x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};});
                const overlaps=[];for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];if(Math.min(a.right,b.right)-Math.max(a.x,b.x)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1)overlaps.push([a.id,b.id]);}
                return{overflow:document.documentElement.scrollWidth>innerWidth,outside:boxes.filter(b=>b.x<0||b.right>innerWidth+1||b.y<header.y||b.bottom>header.bottom+1),overlaps,textFits:document.querySelector('#copyStudentLink span').scrollWidth<=document.querySelector('#copyStudentLink span').clientWidth};
            });
            assert.equal(layout.overflow,false,JSON.stringify({width,layout}));assert.deepEqual(layout.outside,[],JSON.stringify({width,layout}));assert.deepEqual(layout.overlaps,[],JSON.stringify({width,layout}));assert.equal(layout.textFits,true);
            if(width===1440)await t.screenshot({path:path.join(out,'whiteboard-direct-student-link-desktop-20261129.png')});
        }
        await t.setViewportSize({width:390,height:844});await t.waitForFunction(()=>Konva.stages[0].width()===390);await t.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const mobileCopy=t.waitForResponse(r=>new URL(r.url()).pathname===`/api/boards/students/${pupil.id}/access-link`);await t.locator('#copyStudentLink').click();await mobileCopy;await t.waitForFunction(()=>!document.querySelector('#copyStudentLink').disabled);assert.equal(await t.evaluate(()=>navigator.clipboard.readText()),replacement);
        await t.screenshot({path:path.join(out,'whiteboard-teacher-logo-figures-mobile-20261129.png')});
        assert.ok(requests.some(r=>r.scoped));assert.ok(requests.every(r=>!r.auth&&!r.leak&&(!r.scoped||r.path.startsWith('/api/boards'))));assert.deepEqual(errors,[]);
        console.log(JSON.stringify({permanentLink:true,noLogin:true,accountHasSameBoards:true,isolatedStudent:true,realtimeWriting:true,newBoardsAppear:true,rotatedLinkRevoked:true,pinnedGeometry:true,distinctCuboid:true,logo:true,mobile:true,errors},null,2));
    }finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
