// All writes use a new disposable localhost student and their boards.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.equal(r.status,200);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test');
    const api=async(account,url,data)=>{const r=await fetch(base+url,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const body=await r.json();assert.ok(r.ok,`${r.status}: ${JSON.stringify(body)}`);return body;};
    const person=(await api(teacher,'/api/admin/students',{email:'board-navigation-'+Date.now(),display_name:'Uczeń nawigacja QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const student=await login(person.email),makeBoard=async title=>(await api(teacher,'/api/boards',{title,owner_id:person.id})).board;
    const older=await makeBoard('Starsza tablica'),newer=await makeBoard('Nowsza tablica');
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const errors=[],contexts=[];
    const open=async(account,url,viewport={width:1440,height:1000})=>{
        const context=await browser.newContext({viewport,hasTouch:true,deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base+url);return page;
    };
    try{
        const t=await open(teacher,'/tablica.html?board='+older.id);await idle(t);
        assert.deepEqual(await t.locator('.primary-tools [data-tool]').evaluateAll(buttons=>buttons.map(b=>b.dataset.tool)),['hand','select','pen','line','eraser','erase']);
        await t.locator('#toggleGeometry').click();
        assert.deepEqual(await t.locator('.geometry-group').first().locator('[data-tool]').evaluateAll(buttons=>buttons.map(b=>b.dataset.tool)),[
            'diagram:triangle','diagram:right-triangle','diagram:square','rect','diagram:parallelogram','diagram:diamond','diagram:trapezoid','diagram:right-trapezoid','circle','diagram:angle','diagram:number-line','diagram:axes','arrow']);
        assert.equal(await t.locator('[data-tool="diagram:double-arrow"]').count(),0);
        await t.screenshot({path:path.join(output,'whiteboard-sharp-tools-20261128.png')});
        await t.locator('[data-polynomial="linear"]').click();await idle(t);await t.locator('#graphEditor').waitFor();
        assert.equal(await t.locator('#graphMode').inputValue(),'linear');
        await t.locator('#graphA').fill('-1/2');await t.locator('#graphB').fill('2,5');await t.locator('#submitGraph').click();await idle(t);
        await t.locator('#graphEditor').waitFor({state:'hidden'});await t.locator('#editGraph').click();
        assert.equal(await t.locator('#graphA').inputValue(),'-1/2');assert.equal(await t.locator('#graphB').inputValue(),'2.5');
        await t.locator('[data-cancel-editor="graph"]').click();
        await t.locator('#toggleGeometry').click();await t.locator('[data-polynomial="quadratic"]').click();await idle(t);
        await t.locator('#graphA').fill('0');await t.locator('#submitGraph').click();await t.locator('#graphError').filter({hasText:'różne od zera'}).waitFor();
        await t.locator('#graphA').fill('1/2');await t.locator('#graphB').fill('-2');await t.locator('#graphC').fill('-1');
        await t.screenshot({path:path.join(output,'whiteboard-quadratic-coefficients-20261128.png')});
        await t.locator('#submitGraph').click();await idle(t);await t.locator('#graphEditor').waitFor({state:'hidden'});
        for(const size of [{width:390,height:844},{width:844,height:390}]){
            await t.setViewportSize(size);await t.waitForFunction(w=>Konva.stages[0].width()===w,size.width);
            await t.locator('#editGraph').click();await t.locator('#graphEditor').waitFor();
            const editor=await t.locator('#graphEditor').boundingBox(),workspace=await t.locator('#workspace').boundingBox();
            assert.ok(editor.y>=workspace.y&&editor.y+editor.height<=workspace.y+workspace.height,'Graph editor must remain scrollable inside a short viewport.');
            await t.locator('#submitGraph').scrollIntoViewIfNeeded();await t.locator('#submitGraph').click();await idle(t);
        }
        await t.setViewportSize({width:1440,height:1000});await t.waitForFunction(()=>Konva.stages[0].width()===1440);
        await t.locator('#zoomIn').click();await t.mouse.move(1100,700);await t.mouse.wheel(160,240);
        const view=()=>t.evaluate(()=>{const s=Konva.stages[0];return {x:s.x(),y:s.y(),scale:s.scaleX()};});
        const beforeFit=await view();await t.locator('#fitBoard').click();assert.equal(await t.locator('#fitBoard').getAttribute('aria-pressed'),'true');
        await t.locator('#fitBoard').click();assert.deepEqual(await view(),beforeFit);
        await t.locator('#zoomValue').click();
        await t.locator('#toggleGeometry').click();await t.locator('[data-tool="diagram:angle"]').click();await t.locator('#toggleGeometry').click();
        await t.mouse.move(700,420);await t.mouse.down();await t.mouse.move(920,600,{steps:8});await t.mouse.up();await idle(t);
        await t.locator('[data-tool="select"]').click();
        const arc=await t.evaluate(()=>{
            const s=Konva.stages[0],arc=s.findOne('.angle-arc'),group=arc.getParent().getParent();
            group.fire('transformstart');group.scale({x:2.1,y:.55});group.fire('transform');
            const points=arc.points(),w=220,h=180,sx=group.scaleX(),sy=group.scaleY();
            const radii=[];for(let i=0;i<points.length;i+=2)radii.push(Math.hypot((points[i]-.08*w)*sx,(points[i+1]-.88*h)*sy));
            group.fire('transformend');return {spread:Math.max(...radii)-Math.min(...radii),radius:radii[0]};
        });assert.ok(arc.spread<1e-7,JSON.stringify(arc));await idle(t);
        const saved=(await api(teacher,'/api/boards/'+older.id)).changes.filter(c=>!c.deleted).map(c=>c.object);
        assert.ok(saved.some(v=>v.expression==='(-1/2)*x+(2.5)'));assert.ok(saved.some(v=>v.expression==='(1/2)*x^2+(-2)*x+(-1)'));
        const plots=saved.filter(v=>v.shape==='axes');
        assert.ok(plots[0].x+plots[0].width<plots[1].x||plots[1].x+plots[1].width<plots[0].x||plots[0].y+plots[0].height<plots[1].y||plots[1].y+plots[1].height<plots[0].y,'Preset plots must not overlap.');
        const s=await open(student,'/tablica.html',{width:390,height:844});await s.locator('#boardLibraryList a').nth(1).waitFor();
        assert.equal(await s.locator('#workspace').isVisible(),false);
        assert.ok(await s.evaluate(()=>Konva.stages[0].getLayers().flatMap(l=>[l.getCanvas()._canvas,l.getHitCanvas()._canvas]).reduce((n,c)=>n+c.width*c.height*4,0))<500,'The library must release large drawing buffers.');
        assert.deepEqual(await s.locator('#boardLibraryList a').evaluateAll(rows=>rows.map(r=>r.dataset.board)),[newer.id,older.id]);
        const listRequests=[];s.on('request',r=>{if(new URL(r.url()).pathname==='/api/boards'&&r.method()==='GET')listRequests.push(Date.now());});
        const started=Date.now(),latest=await makeBoard('Dzisiejsza tablica');
        await s.locator(`#boardLibraryList a[data-board="${latest.id}"]`).waitFor();const visibleAfter=Date.now()-started;
        assert.ok(visibleAfter<2200,`New board appeared after ${visibleAfter} ms`);
        assert.equal(await s.locator('#boardLibraryList a').first().getAttribute('data-board'),latest.id);
        await s.screenshot({path:path.join(output,'whiteboard-student-library-mobile-20261128.png')});
        await s.locator(`[data-board="${older.id}"]`).click();await s.locator('#workspace').waitFor();await idle(s);
        assert.equal(await s.locator('[data-tool="hand"]').getAttribute('aria-pressed'),'true');
        assert.equal(await s.locator('[data-tool="text"]').isVisible(),false);
        const requestsAtEntry=listRequests.length;await s.waitForTimeout(2200);assert.equal(listRequests.length,requestsAtEntry,'Library polling must stop inside a board.');
        await s.locator('[data-tool="pen"]').click();
        const draw=await s.context().newCDPSession(s),rect=await s.locator('#boardCanvas').boundingBox();
        await draw.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:100,y:rect.y+220,id:7}]});
        for(let i=1;i<10;i++)await draw.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:100+i*6,y:rect.y+220+i*3,id:7}]});
        await draw.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await draw.detach();await idle(s);
        assert.ok((await api(student,'/api/boards/'+older.id)).changes.some(c=>c.object?.type==='pen'));
        await s.locator('[data-tool="hand"]').click();
        const viewportResults=[];
        for(const size of [{width:320,height:740},{width:390,height:844},{width:844,height:390},{width:768,height:1024},{width:1024,height:768}]){
            await s.setViewportSize(size);await s.waitForFunction(width=>Konva.stages[0].width()===width,size.width);
            await s.locator('#zoomValue').click();
            await s.locator('#boardCanvas').focus();
            const before=await s.evaluate(()=>({x:Konva.stages[0].x(),y:Konva.stages[0].y()}));
            const cdp=await s.context().newCDPSession(s),box=await s.locator('#boardCanvas').boundingBox();
            const y=box.y+Math.min(box.height-85,box.height*.65),x=size.width*.5;
            await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
            await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-55,y:y-25,id:1}]});
            await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
            await s.waitForTimeout(80);
            const after=await s.evaluate(()=>({x:Konva.stages[0].x(),y:Konva.stages[0].y()}));assert.ok(Math.abs(after.x-before.x)>20);
            await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-30,y,id:2},{x:x+30,y,id:3}]});
            const oldScale=await s.evaluate(()=>Konva.stages[0].scaleX());
            await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-65,y,id:2},{x:x+65,y,id:3}]});
            await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
            const scale=await s.evaluate(()=>Konva.stages[0].scaleX());assert.ok(scale>oldScale);
            await cdp.detach();
            assert.equal(await s.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            assert.equal(await s.locator('#backToAccount').isVisible(),true);assert.equal(await s.locator('#boardLibraryButton').isVisible(),true);
            viewportResults.push({...size,pan:true,pinch:true});
            if(size.width===390||size.width===768){
                await s.locator('#fitBoard').click();await s.waitForTimeout(80);
                const ink=await s.evaluate(()=>{const l=Konva.stages[0].getLayers()[1],c=l.getCanvas()._canvas,p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<p.length;i+=4)if(p[i])n++;return n;});
                assert.ok(ink>500,'Fitted board must show saved content.');
                await s.screenshot({path:path.join(output,`whiteboard-student-board-${size.width===390?'mobile':'tablet'}-20261128.png`)});
                await s.locator('#fitBoard').click();
            }
        }
        await s.locator('#boardLibraryButton').click();await s.locator('#boardLibrary').waitFor();
        await s.waitForTimeout(1250);assert.ok(listRequests.length>requestsAtEntry);
        assert.equal(await s.locator('#boardLibraryList a').count(),3);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({board:older.id,visibleAfter,viewports:viewportResults,errors},null,2));
    }finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
