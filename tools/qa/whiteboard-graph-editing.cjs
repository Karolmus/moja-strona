// Disposable localhost accounts only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Karol Musioł',email:'graph-editing-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Aleksandra Kowalska',email:'graph-editing-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const palette=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Funkcje predefiniowane'})).board;
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Edycja wykresów'})).board;
    const seeded=[];for(const [i,expression] of ['(2)*x+(1)','abs(x)-2','(1)*sin((1)*(x-(0)))+(0)',''].entries()){
        const row=await api(teacher,`/api/boards/${board.id}/objects`,{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'diagram',shape:'axes',x:2600+i*560,y:280,width:448,height:392,color:'#202631',stroke:2,xStep:1,yStep:1,functionRefs:{},...(expression?{expression,functionName:'f'}:{})}});seeded.push(row.change);
    }
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const point=(page,id,x=60,y=170)=>page.evaluate(({id,x,y})=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),p=node.getAbsoluteTransform().point({x,y}),r=stage.container().getBoundingClientRect();return {x:r.x+p.x,y:r.y+p.y};},{id,x,y});
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html?board='+palette.id);await idle(t);
        for(const mode of ['linear','quadratic','sin','cos','tan','homographic','exponential','logarithmic']){
            await t.locator(`[data-${['linear','quadratic'].includes(mode)?'polynomial':'trig'}="${mode}"]`).click();await t.locator('#graphEditor').waitFor();await idle(t);
            assert.equal(await t.locator('#graphMode').inputValue(),mode);assert.equal(await t.locator('#graphExpression').isVisible(),false);
            const labels=await t.locator('#graphCoefficients label:visible > span').allTextContents();assert.deepEqual(labels,mode==='homographic'?['a','p','q']:['sin','cos','tan'].includes(mode)?['a','b','p','q']:mode==='quadratic'?['a','b','c']:mode==='linear'?['a','b']:['a']);
            await t.locator('[data-cancel-editor="graph"]').click();
        }
        await t.locator('#geometryDock').click();await frame(t);
        for(const width of [1920,1366,1024,768]){
            await t.setViewportSize({width,height:900});await frame(t);
            const layout=await t.evaluate(()=>{
                const panel=document.querySelector('#geometryToolbar'),buttons=[...panel.querySelectorAll('button')].map(button=>({id:button.id,r:button.getBoundingClientRect()})).filter(({r})=>r.width&&r.height);
                return {width:innerWidth,panelWidth:panel.getBoundingClientRect().width,scrollable:panel.scrollHeight>panel.clientHeight,headings:[...panel.querySelectorAll('.geometry-group > span')].some(el=>getComputedStyle(el).display!=='none'),centers:buttons.map(({r})=>r.x+r.width/2),overlap:buttons.slice(2).some(({r},i)=>r.y<buttons[i+1].r.bottom-1)};
            });assert.ok(layout.panelWidth<=76,JSON.stringify(layout));assert.equal(layout.headings,false);assert.equal(layout.overlap,false);assert.equal(layout.scrollable,true);assert.ok(Math.max(...layout.centers)-Math.min(...layout.centers)<1,JSON.stringify(layout));
            await t.locator('[data-trig="logarithmic"]').click();await t.locator('#graphEditor').waitFor();await idle(t);assert.equal(await t.locator('#graphMode').inputValue(),'logarithmic');await t.locator('[data-cancel-editor="graph"]').click();
            if(width===1366)await t.screenshot({path:path.join(out,'whiteboard-flat-vertical-tools.png'),scale:'css'});
        }
        await t.setViewportSize({width:1920,height:1080});await frame(t);await t.locator('#geometryDock').click();
        await t.goto(base+'/tablica.html?board='+board.id);await idle(t);await t.locator('#fitBoard').click();await frame(t);
        const initial=(await api(teacher,`/api/boards/${board.id}`)).changes.filter(row=>row.object).length;
        for(const tool of ['pen','hand','select']){
            await t.locator(`[data-tool="${tool}"]`).click();const p=await point(t,seeded[0].id);await t.mouse.dblclick(p.x,p.y,{delay:120});
            await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),'linear');await idle(t);
            assert.equal((await api(teacher,`/api/boards/${board.id}`)).changes.filter(row=>row.object).length,initial,'Double-clicks must not add ink dots.');await t.locator('[data-cancel-editor="graph"]').click();
        }
        await t.locator('[data-tool="pen"]').click();let p=await point(t,seeded[1].id);await t.mouse.dblclick(p.x,p.y);await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),'custom');assert.equal(await t.locator('#graphExpression').inputValue(),'abs(x)-2');await t.locator('[data-cancel-editor="graph"]').click();
        await t.locator('[data-tool="hand"]').click();p=await point(t,seeded[2].id);await t.mouse.dblclick(p.x,p.y);await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),'sin');
        for(const [id,value] of [['graphA','2'],['graphB','3'],['graphC','1/2'],['graphD','-1']])await t.locator('#'+id).fill(value);
        const saved=t.waitForResponse(r=>r.url().endsWith('/objects')&&r.request().method()==='POST'&&r.request().postDataJSON().id===seeded[2].id);await t.locator('#submitGraph').click();const changed=(await (await saved).json()).change;await idle(t);assert.equal(changed.object.expression,'(2)*sin((3)*(x-(1/2)))+(-1)');
        p=await point(t,seeded[2].id);await t.mouse.dblclick(p.x,p.y);
        try{await t.locator('#graphEditor').waitFor();}catch(error){
            console.error(await t.evaluate(({p,id})=>({p,tool:document.querySelector('[data-tool][aria-pressed="true"]')?.dataset.tool,hit:document.elementFromPoint(p.x,p.y)?.outerHTML.slice(0,250),pending:document.querySelector('#boardApp').dataset.pending,toast:document.querySelector('#boardToast').textContent,graph:Konva.stages[0].findOne('#'+id)?.getAttrs()}),{p,id:seeded[2].id}));
            await t.screenshot({path:path.join(out,'whiteboard-graph-doubleclick-debug.png'),scale:'css'});throw error;
        }
        assert.equal(await t.locator('#graphC').inputValue(),'1/2');assert.equal(await t.locator('#graphD').inputValue(),'-1');
        await t.screenshot({path:path.join(out,'whiteboard-trig-parameter-editor.png'),scale:'css'});await t.locator('[data-cancel-editor="graph"]').click();
        await t.locator('[data-tool="hand"]').click();p=await point(t,seeded[3].id);await t.mouse.dblclick(p.x,p.y);await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),'custom');assert.equal(await t.locator('#graphExpression').inputValue(),'');await t.locator('#graphExpression').fill('x^3');await t.locator('#submitGraph').click();await t.locator('#graphEditor').waitFor({state:'hidden'});await idle(t);
        const s=await open(student);await s.goto(base+'/tablica.html?board='+board.id);await idle(s);await s.locator('#fitBoard').click();await frame(s);p=await point(s,seeded[2].id);await s.mouse.dblclick(p.x,p.y);assert.equal(await s.locator('#graphEditor').isVisible(),false);
        await t.locator('[data-tool="pen"]').click();p=await point(t,seeded[0].id);const ink=t.waitForResponse(r=>r.url().endsWith('/objects')&&r.request().method()==='POST'&&r.request().postDataJSON().object?.type==='pen');await t.mouse.move(p.x,p.y);await t.mouse.down();await t.mouse.move(p.x+80,p.y+35,{steps:10});await t.mouse.up();const stroke=(await (await ink).json()).change;await idle(t);await s.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id),stroke.id);
        p=await point(t,seeded[0].id,130,220);const dot=t.waitForResponse(r=>r.url().endsWith('/objects')&&r.request().method()==='POST'&&r.request().postDataJSON().object?.type==='pen');await t.mouse.click(p.x,p.y);assert.equal(await t.locator('#boardApp').getAttribute('data-pending'),'true');assert.equal((await dot).status(),200);await idle(t);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({allEightEditorsOpen:true,predefinedParameters:true,flatVerticalToolbar:true,doubleClickPenHandSelect:true,noAccidentalDots:true,customAndEmptyGraphsEditable:true,savedParametersReopen:true,studentsReadOnly:true,ordinaryInkUnchanged:true,singleDotsSaved:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
