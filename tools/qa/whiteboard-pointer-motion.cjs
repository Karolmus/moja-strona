// Isolated localhost accounts; measures actual displayed motion, including network jitter.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',baseline=process.env.WHITEBOARD_POINTER_BASELINE==='1';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const result=await r.json();assert.ok(r.ok,JSON.stringify(result));return result;}
    const teacher=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const pupil=await api(teacher,'/api/admin/students',{email:'pointer-motion-'+suffix,display_name:'Test ruchu kursora'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Ruch bez pisania'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],traffic=[];let closing=false;
    async function open(account){
        const context=await browser.newContext({viewport:{width:1280,height:1000},deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);let count=0;
        await page.route('**/live',async route=>{try{const started=Date.now(),body=route.request().postData();await delay(40);const response=await route.fetch();await delay(40+(++count%7===0?90:0));traffic.push({at:started,account:account.user.id,body:JSON.parse(body),ms:Date.now()-started});await route.fulfill({response});}catch(error){if(!closing)errors.push(error.message);}});
        await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;
    }
    async function monitor(page,kind){await page.evaluate(kind=>{
        if(kind==='ink'){
            window.motionHandoffs=[];
            if(!window.monitorInkDestroy){
                const original=Konva.Group.prototype.destroy;window.monitorInkDestroy=true;
                Konva.Group.prototype.destroy=function(...args){if(this.hasName('peer-draft'))window.motionHandoffs.push({key:this.getAttr('draftId'),path:this.find('Path')[0]?.data()});return original.apply(this,args);};
            }
        }
        const values=[];let running=true,previous='',start=performance.now();
        function tick(time){
            if(!running)return;
            const node=kind==='hover'?document.querySelector('.peer-board-cursor'):Konva.stages[0].find('.peer-draft').find(node=>node.find('Path').length)?.find('Path')[0];
            const value=node?(kind==='hover'?getComputedStyle(node).transform:node.data()):'';
            if(value&&value!==previous){values.push(time);previous=value;}
            requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
        window.stopMotionMonitor=()=>{
            running=false;const end=performance.now(),times=values.filter(time=>time>start+500&&time<end-100),duration=Math.max(1,end-start-600),gaps=times.slice(1).map((time,index)=>time-times[index]).sort((a,b)=>a-b);
            return {updates:times.length,coverage:Math.round(times.length*16.667/duration*1000)/1000,p95GapMs:gaps[Math.floor(gaps.length*.95)]||0,maxGapMs:gaps.at(-1)||0};
        };
    },kind);}
    async function motion(writer,viewer,kind,y){
        await writer.locator('[data-tool="pen"]').click();const box=await writer.locator('#boardCanvas').boundingBox();await writer.mouse.move(190,box.y+y);await delay(600);await monitor(viewer,kind);
        if(kind==='ink')await writer.mouse.down();
        for(let i=1;i<=150;i++){await writer.mouse.move(190+i*4,box.y+y+Math.sin(i/14)*35);await delay(16);}
        const report=await viewer.evaluate(()=>window.stopMotionMonitor());
        if(kind==='ink'){
            await writer.mouse.up();await writer.locator('#boardApp[data-pending="false"]').waitFor();await viewer.waitForFunction(()=>Konva.stages[0].find('.peer-draft').length===0);
            report.handoffSmooth=await viewer.evaluate(()=>motionHandoffs.length>0&&motionHandoffs.every(item=>item.path===Konva.stages[0].findOne('#'+item.key)?.find('Path')[0]?.data()));
            if(!baseline)assert.equal(report.handoffSmooth,true,'Saved ink must replace an already completed preview, not jump ahead.');
        }
        await delay(600);return report;
    }
    try{
        const t=await open(teacher),s=await open(student);await delay(900);
        const teacherHover=await motion(t,s,'hover',350),studentHover=await motion(s,t,'hover',430);
        assert.equal((await api(teacher,'/api/boards/'+board.id)).changes.length,0,'Moving the pointer must not create saved strokes.');
        const teacherInk=await motion(t,s,'ink',350),studentInk=await motion(s,t,'ink',430);
        if(!baseline)for(const report of [teacherHover,studentHover,teacherInk,studentInk]){assert.ok(report.coverage>.8,JSON.stringify(report));assert.ok(report.p95GapMs<40,JSON.stringify(report));}
        const idleStart=Date.now();await delay(1800);const idleRequests=traffic.filter(item=>item.at>=idleStart+800).length;
        assert.equal((await api(teacher,'/api/boards/'+board.id)).changes.filter(item=>item.object).length,2);assert.deepEqual(errors,[]);
        const report={baseline,simulatedRttMs:80,jitterEverySeventhRequestMs:90,teacherHover,studentHover,teacherInk,studentInk,idleRequestsInLastSecond:idleRequests,errors};
        fs.writeFileSync('/private/tmp/ds-pointer-'+(baseline?'before':'after')+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
    }finally{closing=true;for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
