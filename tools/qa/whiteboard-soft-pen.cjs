// Disposable localhost board only. Checks the new pen across saving, reload and student view.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function login(email){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(r.ok);return r.json();}
async function main(){
    const teacher=await login('board-teacher@example.test');
    const api=async(route,data)=>{const r=await fetch(base+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;};
    const person=(await api('/api/admin/students',{email:'soft-pen-'+Date.now(),display_name:'Delikatne pióro QA',password:'local-preview-password',level:'matura_podstawowa'})).student;
    const student=await login(person.email),board=(await api('/api/boards',{owner_id:person.id,title:'Delikatne pióro'})).board,route='/api/boards/'+board.id,url=base+'/tablica.html?board='+board.id;
    const legacy=(await api(route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'pen',x:200,y:120,color:'#202631',stroke:4,smooth:true,points:[0,0,30,30,60,-10,90,20,120,0]}})).change;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const open=async account=>{const c=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2});contexts.push(c);await c.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),account.token);const p=await c.newPage();p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));await p.goto(url);await p.waitForFunction(id=>!!window.Konva?.stages[0]?.findOne('#'+id),legacy.id);return p;};
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
    const screen=(p,x,y)=>p.evaluate(({x,y})=>{const s=Konva.stages[0],r=s.container().getBoundingClientRect();return{x:r.left+s.x()+x*s.scaleX(),y:r.top+s.y()+y*s.scaleY()};},{x,y});
    const paths=p=>p.evaluate(()=>Object.fromEntries(Konva.stages[0].find('Group').filter(g=>g.id()&&g.getAttr('boardType')==='pen').map(g=>[g.id(),g.findOne('Path').data()])));
    try{
        const t=await open(teacher),before=(await paths(t))[legacy.id];
        await t.locator('#strokeWidth').focus();await t.keyboard.press('Home');for(let i=0;i<3;i++)await t.keyboard.press('ArrowRight');
        await t.locator('[data-tool="pen"]').click();const start=await screen(t,200,260);await t.mouse.move(start.x,start.y);await t.mouse.down();
        for(let i=1;i<=55;i++){const p=await screen(t,200+i*4,260+Math.sin(i/6)*30);await t.mouse.move(p.x,p.y);}
        await t.mouse.up();await idle(t);const dot=await screen(t,540,280);await t.mouse.click(dot.x,dot.y);await idle(t);
        await t.evaluate(()=>{const s=Konva.stages[0],content=s.container().querySelector('.konvajs-content'),r=content.getBoundingClientRect();for(let i=0;i<30;i++){const type=i===0?'pointerdown':i===29?'pointerup':'pointermove';content.dispatchEvent(new PointerEvent(type,{pointerId:77,pointerType:'pen',pressure:.15+i/40,button:0,buttons:i===29?0:1,bubbles:true,clientX:r.left+s.x()+(650+i*4)*s.scaleX(),clientY:r.top+s.y()+(260+Math.sin(i/5)*35)*s.scaleY()}));}});await idle(t);
        const snapshot=(await api(route)).changes.filter(c=>c.object),fresh=snapshot.filter(c=>c.id!==legacy.id);
        assert.equal(fresh.length,3);assert.ok(fresh.every(c=>c.object.penStyle==='soft'));assert.equal(fresh.filter(c=>c.object.pressure).length,1);
        const drawn=await paths(t);assert.equal(drawn[legacy.id],before);assert.ok(fresh.every(c=>drawn[c.id]?.length>10&&!/NaN|Infinity/.test(drawn[c.id])));
        const child=await open(student);await child.waitForFunction(n=>Konva.stages[0].find('Path').length===n,4);assert.deepEqual(await paths(child),drawn);
        await t.reload();await t.waitForFunction(n=>window.Konva?.stages[0]?.find('Path').length===n,4);assert.deepEqual(await paths(t),drawn);
        await t.screenshot({path:'/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf/whiteboard-soft-pen-20261129.png'});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url,thirdPreset:true,mouse:true,stylusPressure:true,tapsVisible:true,savedAndReloaded:true,studentMatches:true,legacyUnchanged:true,errors},null,2));
    }finally{for(const c of contexts)await c.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
