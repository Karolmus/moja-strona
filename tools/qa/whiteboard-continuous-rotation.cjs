// Disposable localhost board only; uses real pointer drags, never production data.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799';
async function login(email){
    const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});
    assert.ok(response.ok);return response.json();
}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    const api=async(path,data)=>{
        const response=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
        const value=await response.json();assert.ok(response.ok,JSON.stringify(value));return value;
    };
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Test płynnego obrotu'})).board,path='/api/boards/'+board.id;
    const record=(await api(path+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'rect',x:700,y:350,width:240,height:160,color:'#202631',stroke:2}})).change;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    async function open(account){
        const context=await browser.newContext({viewport:{width:1440,height:960}});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(id=>!!window.Konva?.stages[0]?.findOne('#'+id),record.id);await idle(page);return page;
    }
    try{
        const t=await open(teacher),s=await open(student);await t.bringToFront();await t.locator('[data-tool="select"]').click();
        const geometry=await t.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),rect=stage.container().getBoundingClientRect(),box=node.getClientRect();return {x:rect.left+box.x,y:rect.top+box.y+box.height/2};},record.id);
        await t.mouse.click(geometry.x,geometry.y);await t.waitForFunction(()=>Konva.stages[0].findOne('Transformer').nodes().length===1);
        const drag=await t.evaluate(()=>{
            const stage=Konva.stages[0],tr=stage.findOne('Transformer'),box=tr.nodes()[0].getClientRect(),rect=stage.container().getBoundingClientRect(),anchor=tr.findOne('.rotater').getAbsolutePosition();
            const cx=box.x+box.width/2,cy=box.y+box.height/2;return {cx:rect.left+cx,cy:rect.top+cy,vx:anchor.x-cx,vy:anchor.y-cy};
        });
        await t.mouse.move(drag.cx+drag.vx,drag.cy+drag.vy);await t.mouse.down();
        const angles=[2.5,4.2,40.5,42.4,44.1,45.7,47.3,49.2];
        let lastAngle;
        for(const angle of angles){
            const radians=angle*Math.PI/180;
            await t.mouse.move(drag.cx+drag.vx*Math.cos(radians)-drag.vy*Math.sin(radians),drag.cy+drag.vx*Math.sin(radians)+drag.vy*Math.cos(radians));
            const actual=await t.evaluate(id=>Konva.stages[0].findOne('#'+id).rotation(),record.id);
            // Mouse coordinates are quantized to screen pixels by Chromium.
            assert.ok(Math.abs(actual-angle)<.65,JSON.stringify({angle,actual}));lastAngle=actual;
        }
        await t.mouse.up();await idle(t);
        const saved=async()=>(await api(path)).changes.find(change=>change.id===record.id).object.rotation||0;
        assert.ok(Math.abs(await saved()-lastAngle)<.01);
        await s.waitForFunction(({id,angle})=>Math.abs(Konva.stages[0].findOne('#'+id).rotation()-angle)<.01,{id:record.id,angle:lastAngle});
        await t.locator('#boardCanvas').focus();await t.keyboard.press('Control+z');await idle(t);assert.equal(await saved(),0);
        await t.keyboard.press('Control+y');await idle(t);assert.ok(Math.abs(await saved()-lastAngle)<.01);
        await t.reload();await t.waitForFunction(({id,angle})=>Math.abs(Konva.stages[0]?.findOne('#'+id)?.rotation()-angle)<.01,{id:record.id,angle:lastAngle});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({continuousAngles:angles,persistent:true,synchronized:true,undoRedo:true,reload:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
