// Disposable localhost accounts and board only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Anna Nowak',email:'selection-color-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Alicja Nowak',email:'selection-color-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Kolor zaznaczenia'})).board,route='/api/boards/'+board.id;
    const add=async object=>(await api(teacher,route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object})).change;
    const ink={type:'pen',color:'#202631',stroke:3,smooth:true,penStyle:'soft',points:[0,0,20,20,50,5,80,40,120,0]};
    const pen=await add({...ink,x:2800,y:280}),line=await add({type:'line',x:3000,y:280,color:'#202631',stroke:2,points:[0,0,200,60]}),arrow=await add({type:'arrow',x:2800,y:420,color:'#202631',stroke:2,points:[0,0,100,100]});
    const text=await add({type:'text',x:3300,y:420,color:'#202631',fontSize:24,text:'Wyznacz miejsca zerowe.'});
    const formula=await add({type:'formula',x:3300,y:280,color:'#202631',fontSize:24,tex:'x^{2}-4',width:200,height:45});
    const graph=await add({type:'diagram',shape:'axes',x:2800,y:600,width:448,height:392,color:'#202631',stroke:2,xStep:1,yStep:1,expression:'1/x',functionName:'f',functionRefs:{}});
    const axis=await add({type:'diagram',shape:'number-line',x:3300,y:660,width:448,height:56,color:'#202631',stroke:2,xStep:1});
    const shape=await add({type:'diagram',shape:'triangle',x:3500,y:820,width:180,height:160,color:'#202631',stroke:2});
    const eraser=await add({type:'erase',x:3100,y:460,color:'#202631',stroke:8,points:[0,0,30,40]});
    const upload=await fetch(base+route+'/images',{method:'POST',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'image/png'},body:fs.readFileSync('img/logo3.png')});assert.equal(upload.status,201);const imageId=(await upload.json()).image_id,groupId=crypto.randomUUID();
    const header=await add({type:'header',x:3300,y:1050,width:448,height:56,color:'#202631',title:'Lekcja 9 - zadanie 4.1',topic:'Funkcja kwadratowa',section:'praca_domowa',course:'mp',maxPoints:2,groupId});
    const image=await add({type:'image',imageId,x:3300,y:1106,width:448,height:220,groupId});
    const calculator=await add({type:'calculator',x:2800,y:1100,width:248,height:362,color:'#202631',expression:'2+3',result:'5'});
    const outside=await add({...ink,x:5000,y:280});
    const eligible=[pen,line,arrow,text,formula,graph,axis,shape],protectedRows=[eraser,header,image,calculator,outside],original=(await api(teacher,route)).changes;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1200},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const point=(page,x,y)=>page.evaluate(({x,y})=>{const stage=Konva.stages[0],r=stage.container().getBoundingClientRect();return {x:r.x+stage.x()+x*stage.scaleX(),y:r.y+stage.y()+y*stage.scaleY()};},{x,y});
    async function rendered(page,color){await page.waitForFunction(({pen,graph,color})=>{
        const stage=Konva.stages[0],ink=stage.findOne('#'+pen)?.getChildren()[0],curve=stage.findOne('#'+graph)?.findOne('.function-curve');
        return ink?.fill()===color&&curve?.find('Line').every(line=>line.stroke()===color)&&curve.findOne('.graph-formula');
    },{pen:pen.id,graph:graph.id,color});}
    const snapshot=async()=>new Map((await api(teacher,route)).changes.map(row=>[row.id,row]));
    try{
        const t=await open(teacher),s=await open(student);await t.locator('#fitBoard').click();await frame(t);await t.locator('[data-tool="select"]').click();
        const start=await point(t,2700,200),end=await point(t,4050,1520);await t.mouse.move(start.x,start.y);await t.mouse.down();await t.mouse.move(end.x,end.y,{steps:10});await t.mouse.up();await frame(t);
        const selected=await t.evaluate(()=>Konva.stages[0].findOne('Transformer').nodes().map(node=>node.id()));for(const row of [...eligible,eraser,header,image,calculator])assert.ok(selected.includes(row.id));assert.equal(selected.includes(outside.id),false);
        const post=t.waitForRequest(r=>r.url().endsWith('/style'));await t.locator('.quick-color[data-color="#dc2626"]').click();const payload=(await post).postDataJSON();assert.equal(payload.items.length,eligible.length);await idle(t);await rendered(t,'#dc2626');await rendered(s,'#dc2626');
        let current=await snapshot();for(const row of eligible){assert.equal(current.get(row.id).object.color,'#dc2626');assert.equal(current.get(row.id).object.x,row.object.x);assert.equal(current.get(row.id).object.y,row.object.y);}for(const row of protectedRows)assert.deepEqual(current.get(row.id).object,row.object);
        assert.equal(current.get(graph.id).object.curveColor,'#dc2626');const labelPixels=await t.evaluate(id=>{
            const image=Konva.stages[0].findOne('#'+id).findOne('.graph-formula').image(),canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d');context.drawImage(image,0,0);
            const data=context.getImageData(0,0,canvas.width,canvas.height).data;let count=0;for(let i=0;i<data.length;i+=4)if(data[i+3]>128&&Math.abs(data[i]-220)<3&&Math.abs(data[i+1]-38)<3&&Math.abs(data[i+2]-38)<3)count++;return count;
        },graph.id);assert.ok(labelPixels>10);
        await t.screenshot({path:path.join(out,'whiteboard-recolored-selection.png'),scale:'css'});
        await t.locator('#undoBoard').click();await idle(t);current=await snapshot();for(const row of original)assert.deepEqual(current.get(row.id).object,row.object);
        await t.locator('#redoBoard').click();await idle(t);await rendered(t,'#dc2626');
        let release,seen;const gate=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{seen=resolve;});let first=true;
        await t.route('**/style',async r=>{if(first){first=false;seen();await gate;}await r.continue();});
        await t.locator('.quick-color[data-color="#16865c"]').click();await started;await t.locator('.quick-color[data-color="#2563eb"]').click();await rendered(t,'#2563eb');release();await idle(t);await t.unroute('**/style');await rendered(t,'#2563eb');await rendered(s,'#2563eb');
        current=await snapshot();for(const row of eligible)assert.equal(current.get(row.id).object.color,'#2563eb');
        await t.locator('#colorToggle').click();await t.locator('#customColor').evaluate(input=>{input.value='#0891b2';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});await idle(t);await rendered(t,'#0891b2');
        await t.keyboard.press('Escape');await t.locator('#boardCanvas').focus();await t.keyboard.press('Control+z');await idle(t);await rendered(t,'#2563eb');
        await t.reload();await idle(t);await rendered(t,'#2563eb');current=await snapshot();for(const row of protectedRows)assert.deepEqual(current.get(row.id).object,row.object);
        await t.locator('[data-tool="select"]').click();const before=(await api(teacher,route)).board.revision;await t.locator('.quick-color[data-color="#e77817"]').click();await frame(t);assert.equal((await api(teacher,route)).board.revision,before);
        await t.locator('[data-tool="pen"]').click();const p=await point(t,4300,800);await t.mouse.move(p.x,p.y);await t.mouse.down();await t.mouse.move(p.x+60,p.y+20,{steps:5});await t.mouse.up();await idle(t);assert.ok((await api(teacher,route)).changes.some(row=>row.object?.type==='pen'&&row.object.color==='#e77817'));
        await s.locator('#fitBoard').click();await frame(s);await s.locator('[data-tool="select"]').click();const q=await point(s,3100,310);await s.mouse.click(q.x,q.y);await s.locator('.quick-color[data-color="#16865c"]').click();await idle(s);await t.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.getChildren()[0].stroke()==='#16865c',line.id);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({marqueeSelection:true,oneBatchForAllObjects:true,penLinesFiguresMathAxesAndCurves:true,graphLabelAndAsymptotes:true,worksForBothParticipants:true,oneUndoAndRedo:true,rapidColorsPreserved:true,customColors:true,imagesHeadingsCalculatorEraserAndUnselectedContentUntouched:true,reloadPersists:true,noSelectionChangesFutureInkOnly:true,errors},null,2));
    }catch(error){const page=contexts[0]?.pages()[0];if(page){console.error(await page.evaluate(()=>({toast:document.querySelector('#boardToast').textContent,pending:document.querySelector('#boardApp').dataset.pending,selected:Konva.stages[0].findOne('Transformer').nodes().map(n=>n.id())})));await page.screenshot({path:path.join(out,'whiteboard-selection-color-debug.png'),scale:'css'});}throw error;
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
