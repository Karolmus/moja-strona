// Compare the cursor hotspot with the path actually painted in each frame, not pending canvas attributes.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',baseline=process.env.WHITEBOARD_ALIGNMENT_BASELINE==='1';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
    async function login(email,password){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200);return response.json();}
    async function api(account,path,data){const response=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const value=await response.json();assert.ok(response.ok,JSON.stringify(value));return value;}
    const teacher=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const pupil=await api(teacher,'/api/admin/students',{email:'cursor-alignment-'+suffix,display_name:'Test zgodności pisaka'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Kursor i końcówka kreski'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];let closing=false;
    async function open(account){
        const context=await browser.newContext({viewport:{width:1280,height:1000},deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));let sequence=0;
        await page.route('**/live',async route=>{try{await delay(40);const response=await route.fetch();await delay(40+(++sequence%7===0?90:0));await route.fulfill({response});}catch(error){if(!closing)errors.push(error.message);}});
        await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;
    }
    async function monitor(page){await page.evaluate(()=>{
        const stage=Konva.stages[0],ink=stage.findOne('.active-ink');let painted=null,running=true;const samples=[],start=performance.now();
        function onDraw(){const node=ink.find('.peer-draft').find(node=>node.find('Path').length);if(!node)return;const bounds=node.find('Path')[0].getClientRect({relativeTo:stage});painted={x:stage.x()+(bounds.x+bounds.width)*stage.scaleX(),y:stage.y()+(bounds.y+bounds.height/2)*stage.scaleY()};}
        ink.on('draw.alignment',onDraw);
        function tick(time){
            if(!running)return;
            const cursor=document.querySelector('.peer-board-cursor[data-drawing="true"]');
            if(painted&&cursor&&!cursor.hidden&&time>start+500){const matrix=new DOMMatrix(getComputedStyle(cursor).transform);samples.push(Math.hypot(matrix.e+2-painted.x,matrix.f+22-painted.y));}
            requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
        window.stopAlignment=()=>{running=false;ink.off('draw.alignment',onDraw);samples.sort((a,b)=>a-b);return {frames:samples.length,medianErrorPx:samples[Math.floor(samples.length*.5)]||0,p95ErrorPx:samples[Math.floor(samples.length*.95)]||0,maxErrorPx:samples.at(-1)||0};};
    });}
    try{
        const t=await open(teacher),s=await open(student),report=[];await delay(800);
        for(const scale of [.5,1,2])for(const [direction,writer,viewer] of [['teacher-student',t,s],['student-teacher',s,t]]){
            for(const page of [writer,viewer])await page.evaluate(scale=>{const stage=Konva.stages[0];stage.scale({x:scale,y:scale});stage.fire('wheel',{evt:new WheelEvent('wheel',{deltaY:0,deltaX:0,cancelable:true})});},scale);
            await writer.locator('[data-tool="pen"]').click();const box=await writer.locator('#boardCanvas').boundingBox();await writer.mouse.move(160,box.y+390);await delay(300);await monitor(viewer);await writer.mouse.down();
            for(let i=1;i<=100;i++){await writer.mouse.move(160+i*9,box.y+390);await delay(16);}
            const value=await viewer.evaluate(()=>window.stopAlignment());report.push({direction,scale,...value});
            await writer.mouse.up();await writer.locator('#boardApp[data-pending="false"]').waitFor();await viewer.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length===0);
            assert.ok(value.frames>60,JSON.stringify(value));if(!baseline)assert.ok(value.p95ErrorPx<1,JSON.stringify(value));
        }
        assert.equal((await api(teacher,'/api/boards/'+board.id)).changes.filter(change=>change.object).length,6);assert.deepEqual(errors,[]);
        fs.writeFileSync('/private/tmp/ds-cursor-alignment-'+(baseline?'before':'after')+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify({baseline,simulatedRttMs:80,jitterMs:90,report,errors},null,2));
    }finally{closing=true;for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
