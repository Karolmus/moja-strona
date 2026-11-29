// Uses disposable localhost accounts and boards; never connects to production.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(r.ok);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test');
    const api=async(route,data)=>{const r=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;};
    const pupil=(await api('/api/admin/students',{email:'placement-'+Date.now(),display_name:'Ustawianie figur QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const student=await login(pupil.email),board=(await api('/api/boards',{title:'Rysowanie i ustawianie',owner_id:pupil.id})).board,route='/api/boards/'+board.id,url=base+'/tablica.html?board='+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const open=async(account,mobile=false)=>{const c=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},deviceScaleFactor:2,hasTouch:mobile});contexts.push(c);await c.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),account.token);const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));await p.goto(url);await p.waitForFunction(()=>Konva.stages[0]&&!document.querySelector('#boardApp').hidden);return p;};
    const scene=async()=>(await api(route)).changes.filter(c=>c.object),idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
    const mode=async(p,tool)=>{const pressed=await p.locator(`[data-tool="${tool}"]`).getAttribute('aria-pressed');if(pressed!=='true'){await p.screenshot({path:'/private/tmp/ds-placement-failure.png'});console.error(await p.evaluate(()=>({tool:document.querySelector('[data-tool][aria-pressed="true"]')?.dataset.tool,view:{x:Konva.stages[0].x(),y:Konva.stages[0].y(),scale:Konva.stages[0].scaleX()},graph:document.querySelector('#graphEditor').getBoundingClientRect().toJSON()})));}assert.equal(pressed,'true');};
    const frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const screen=async(p,x,y)=>p.evaluate(({x,y})=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect();return{x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()};},{x,y});
    const drag=async(p,a,b)=>{await p.mouse.move(a.x,a.y);await p.mouse.down();await p.mouse.move(b.x,b.y,{steps:8});await p.mouse.up();await frame(p);};
    try{
        const t=await open(teacher);await t.locator('#newBoard:not([disabled])').waitFor();
        let release,started,payload,block=true;
        const gate=new Promise(r=>{release=r;}),saving=new Promise(r=>{started=r;}),moveVersions=[];
        t.on('request',r=>{if(r.url()===base+route+'/move')moveVersions.push(r.postDataJSON().items.map(i=>i.expected_version));});
        await t.route(base+route+'/objects',async r=>{if(block){block=false;payload=r.request().postDataJSON();started();await gate;}await r.continue();});
        try{
            await t.locator('[data-tool="rect"]').click();await drag(t,await screen(t,100,100),await screen(t,320,260));await saving;await mode(t,'select');
            await t.waitForFunction(()=>Konva.stages[0].findOne('.selection-region').visible());
            await drag(t,await screen(t,180,180),await screen(t,292,236));
            await drag(t,await screen(t,292,236),await screen(t,348,264));
            const position=await t.evaluate(id=>{const n=Konva.stages[0].findOne('#'+id);return{x:n.x(),y:n.y()};},payload.id);
            assert.deepEqual(position,{x:268,y:184});assert.equal((await scene()).length,0);
            await t.evaluate(id=>{window.placementFrames=[];window.observePlacement=true;const step=()=>{if(!observePlacement)return;const n=Konva.stages[0].findOne('#'+id);placementFrames.push(n&&{x:n.x(),y:n.y()});requestAnimationFrame(step);};requestAnimationFrame(step);},payload.id);
        }finally{release();}
        await idle(t);await frame(t);const positions=await t.evaluate(()=>{observePlacement=false;return placementFrames;});
        assert.ok(positions.length>0);assert.ok(positions.every(p=>p&&p.x===268&&p.y===184),'Save acknowledgement must not jump back to the original position.');
        let saved=await scene();assert.equal(saved[0].object.x,268);assert.equal(saved[0].object.y,184);assert.deepEqual(moveVersions,[[1],[2]]);
        await t.locator('#boardCanvas').focus();for(const x of [212,100,null]){await t.keyboard.press('Control+z');await idle(t);saved=await scene();if(x===null)assert.equal(saved.length,0);else assert.equal(saved[0].object.x,x);}
        for(const x of [100,212,268]){await t.keyboard.press('Control+y');await idle(t);assert.equal((await scene())[0].object.x,x);}
        await mode(t,'select');await t.mouse.click(...Object.values(await screen(t,900,550)));await frame(t);await mode(t,'pen');assert.equal((await scene()).length,1);
        await drag(t,await screen(t,900,600),await screen(t,960,630));await idle(t);await mode(t,'pen');assert.equal((await scene()).filter(c=>c.object.type==='pen').length,1);
        await t.locator('[data-tool="select"]').click();await t.mouse.click(...Object.values(await screen(t,700,400)));await mode(t,'select');
        await t.locator('[data-tool="diagram:cube"]').click();await drag(t,await screen(t,700,100),await screen(t,840,240));await idle(t);await mode(t,'select');
        const cube=(await scene()).find(c=>c.object.shape==='cube');assert.ok(cube);
        await drag(t,await screen(t,770,170),await screen(t,854,198));await idle(t);assert.equal((await scene()).find(c=>c.id===cube.id).object.x,784);
        await t.mouse.click(...Object.values(await screen(t,950,500)));await mode(t,'pen');
        await t.locator('[data-polynomial="linear"]').click();await t.locator('#graphEditor').waitFor();await idle(t);
        const graph=(await scene()).find(c=>c.object.shape==='axes');assert.ok(graph);
        await drag(t,await screen(t,graph.object.x+120,graph.object.y+120),await screen(t,graph.object.x+148,graph.object.y+148));await idle(t);
        assert.equal((await scene()).find(c=>c.id===graph.id).object.x,graph.object.x+28);
        await t.mouse.click(100,700);await mode(t,'pen');assert.equal(await t.locator('#graphEditor').isVisible(),false);
        const child=await open(student,true);await child.locator('#boardHologram').waitFor({state:'hidden'});
        await child.locator('#moreToolsToggle').click();await child.locator('#toggleGeometry').click();await child.locator('[data-tool="diagram:triangle"]').click();
        const touch=await child.context().newCDPSession(child);
        const touchDrag=async(a,b)=>{await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...a,id:1}]});for(let i=1;i<=8;i++)await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:a.x+(b.x-a.x)*i/8,y:a.y+(b.y-a.y)*i/8,id:1}]});await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await frame(child);};
        const canvas=await child.locator('#boardCanvas').boundingBox();
        await touchDrag({x:60,y:canvas.y+220},{x:200,y:canvas.y+360});await idle(child);await mode(child,'select');
        const triangle=(await scene()).find(c=>c.object.shape==='triangle');assert.ok(triangle);
        const center=await child.evaluate(id=>{const n=Konva.stages[0].findOne('#'+id),b=n.getClientRect(),r=Konva.stages[0].container().getBoundingClientRect();return{x:r.left+b.x+b.width/2,y:r.top+b.y+b.height/2};},triangle.id);
        await touchDrag(center,{x:center.x+35,y:center.y+20});await idle(child);
        const moved=(await scene()).find(c=>c.id===triangle.id);assert.ok(moved.object.x>triangle.object.x);assert.ok(moved.object.y>triangle.object.y);
        const count=(await scene()).length;await child.touchscreen.tap(330,canvas.y+500);await frame(child);await mode(child,'pen');assert.equal((await scene()).length,count);await touch.detach();
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url,autoSelection:true,movementBeforeSave:true,repeatedPendingMoves:true,noJumpOnSave:true,undoRedoCreationAndMoves:true,blankClickWithoutDot:true,manualSelectionUnchanged:true,solids:true,graphPresets:true,studentTouch:true,errors},null,2));
    }finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
