// Disposable localhost student and board only. Verifies persisted, collaborative rotation and UI.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(r.ok);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test');
    const api=async(route,data)=>{const r=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;};
    const pupil=(await api('/api/admin/students',{email:'rotation-'+Date.now(),display_name:'Obrót QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const student=await login(pupil.email),board=(await api('/api/boards',{title:'Obrót i miniatury wykresów',owner_id:pupil.id})).board,route='/api/boards/'+board.id,url=base+'/tablica.html?board='+board.id;
    const tasks=(await api('/api/boards/lessons/tasks?course=mp&lesson=8&section=zadania')).tasks;
    const imported=(await api(route+'/lessons',{course:'mp',lesson:8,section:'zadania',from_file:tasks[0].file,to_file:tasks[0].file})).changes;
    const head=imported.find(c=>c.object.type==='header'),block=imported.filter(c=>c.object.groupId===head.object.groupId);
    const rectangle=(await api(route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'rect',x:1050,y:280,width:180,height:100,color:'#202631',stroke:2}})).change;
    await api(route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'diagram',shape:'right-triangle',x:1100,y:550,width:240,height:180,color:'#202631',stroke:2}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const open=async(account,mobile=false)=>{const c=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1680,height:1200},deviceScaleFactor:2,hasTouch:mobile});contexts.push(c);await c.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),account.token);const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));await p.goto(url);return p;};
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
    const scene=async()=>(await api(route)).changes.filter(c=>c.object);
    const screen=async(p,x,y)=>p.evaluate(({x,y})=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect();return{x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()};},{x,y});
    const rotate=async(p,degrees,touch=false)=>{
        await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const points=await p.evaluate(degrees=>{
            const s=Konva.stages[0],tr=s.findOne('Transformer'),r=s.container().getBoundingClientRect(),anchor=tr.findOne('.rotater').getAbsolutePosition();
            const boxes=tr.nodes().map(n=>n.getClientRect()),left=Math.min(...boxes.map(b=>b.x)),right=Math.max(...boxes.map(b=>b.x+b.width)),top=Math.min(...boxes.map(b=>b.y)),bottom=Math.max(...boxes.map(b=>b.y+b.height));
            const cx=(left+right)/2,cy=(top+bottom)/2,vx=anchor.x-cx,vy=anchor.y-cy;
            return Array.from({length:17},(_,i)=>{const a=degrees*Math.PI/180*i/16;return{x:r.left+cx+vx*Math.cos(a)-vy*Math.sin(a),y:r.top+cy+vx*Math.sin(a)+vy*Math.cos(a)};});
        },degrees);
        if(touch){
            const cdp=await p.context().newCDPSession(p);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...points[0],id:1}]});
            for(const point of points.slice(1))await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...point,id:1}]});
            await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();
        }else{await p.mouse.move(points[0].x,points[0].y);await p.mouse.down();for(const point of points.slice(1))await p.mouse.move(point.x,point.y);await p.mouse.up();}
        await idle(p);
    };
    try{
        const t=await open(teacher);await t.waitForFunction(id=>!!Konva.stages[0]?.findOne('#'+id),rectangle.id);await idle(t);
        assert.equal(await t.locator('#boardHologram').isVisible(),false);assert.equal(await t.locator('.graph-preset svg').count(),5);
        for(const box of await t.locator('.graph-preset').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{w:r.width,h:r.height};})))assert.ok(Math.abs(box.w/box.h-1.6)<.01);
        await t.locator('[data-tool="select"]').click();const r=await screen(t,1050,330);await t.mouse.click(r.x,r.y);
        await t.waitForFunction(()=>Konva.stages[0].findOne('Transformer').nodes().length===1);await rotate(t,90);
        let saved=await scene();assert.equal(saved.find(c=>c.id===rectangle.id).object.rotation,90);
        await t.locator('#boardCanvas').focus();await t.keyboard.press('Control+z');await idle(t);saved=await scene();assert.equal(saved.find(c=>c.id===rectangle.id).object.rotation||0,0);
        await t.keyboard.press('Control+y');await idle(t);assert.equal((await scene()).find(c=>c.id===rectangle.id).object.rotation,90);
        const s=await open(student,true);await s.locator('#boardHologram').waitFor();assert.equal(await s.locator('#boardHologram img').evaluate(n=>getComputedStyle(n).animationDuration),'2s');
        await s.screenshot({path:path.join(out,'whiteboard-student-hologram-20261129.png')});await s.locator('#boardHologram').waitFor({state:'hidden',timeout:3000});
        const p=await screen(t,head.object.x+200,head.object.y+20);await t.mouse.click(p.x,p.y);
        await t.waitForFunction(n=>Konva.stages[0].findOne('Transformer').nodes().length===n,block.length);await rotate(t,90);
        saved=await scene();for(const c of block)assert.equal(saved.find(r=>r.id===c.id).object.rotation,90);
        await s.waitForFunction(ids=>ids.every(id=>Konva.stages[0]?.findOne('#'+id)?.rotation()===90),block.map(c=>c.id));
        await t.screenshot({path:path.join(out,'whiteboard-rotated-task-20261129.png')});
        await t.locator('#boardCanvas').focus();await t.keyboard.press('Control+z');await idle(t);saved=await scene();for(const c of block)assert.deepEqual(saved.find(r=>r.id===c.id).object,c.object);
        await t.keyboard.press('Control+y');await idle(t);await t.reload();await t.waitForFunction(id=>Konva.stages[0]?.findOne('#'+id)?.rotation()===90,head.id);
        await t.locator('[data-polynomial="linear"]').click();await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),'linear');await t.locator('[data-cancel-editor="graph"]').click();await idle(t);
        await t.waitForFunction(()=>Konva.stages[0].find('.function-curve').length>0);
        const pdf=t.waitForEvent('download');await t.locator('#exportPdf').click();const download=await pdf;await download.saveAs('/private/tmp/ds-whiteboard-rotated.pdf');assert.ok(fs.readFileSync('/private/tmp/ds-whiteboard-rotated.pdf').subarray(0,5).equals(Buffer.from('%PDF-')));
        await t.setViewportSize({width:390,height:844});await t.locator('.graph-preset').first().scrollIntoViewIfNeeded();
        assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        for(const box of await t.locator('.graph-preset').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{w:r.width,h:r.height};})))assert.ok(Math.abs(box.w/box.h-1.6)<.01);
        await t.screenshot({path:path.join(out,'whiteboard-graph-cards-mobile-20261129.png')});
        await s.locator('#moreToolsToggle').click();await s.locator('[data-tool="select"]').click();await s.locator('#moreToolsToggle').click();
        await s.locator('#fitBoard').click();await s.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const current=(await scene()).find(c=>c.id===head.id).object,click=await screen(s,current.x-current.height/2,current.y+current.width/2);
        await s.mouse.click(click.x,click.y);await s.waitForFunction(n=>Konva.stages[0].findOne('Transformer').nodes().length===n,block.length);await rotate(s,45,true);
        saved=await scene();for(const c of block)assert.ok(Math.abs(saved.find(r=>r.id===c.id).object.rotation-135)<1);
        assert.equal(await s.locator('#boardHologram').isVisible(),false);assert.deepEqual(errors,[]);
        console.log(JSON.stringify({url,singleRotation:true,groupRotation:true,undoRedo:true,reload:true,synchronized:true,touchRotation:true,graphCards:true,studentLogoTwoSeconds:true,pdfBytes:fs.statSync('/private/tmp/ds-whiteboard-rotated.pdf').size,errors},null,2));
    }finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
