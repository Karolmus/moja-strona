// Temporary localhost accounts only. No production service or student data is used.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password='local-preview-password'){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.ok(r.ok);return r.json();}
    const teacher=await login('board-teacher@example.test');
    async function api(path,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
    const pupil=await api('/api/admin/students',{email:'bandwidth-'+crypto.randomUUID().slice(0,8),display_name:'Uczeń transfer QA'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Transfer i jasny motyw'})).board,path='/api/boards/'+board.id;
    const uploaded=await fetch(base+path+'/images',{method:'POST',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'image/webp'},body:fs.readFileSync('zadania/kurs/mp/lekcja_7/info_3.webp')}).then(r=>r.json());assert.ok(uploaded.image_id);
    await api(path+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'image',imageId:uploaded.image_id,x:3000,y:240,width:700,height:500,color:'#202631',stroke:2}});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],packets=[],imageStatuses=[];
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor();
    async function open(session,observe=false){const context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'dark'});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');if(!sessionStorage.getItem('themeInit')){localStorage.removeItem('dsBoardTheme');sessionStorage.setItem('themeInit','yes');}},{token:session.token,email:session.user.email});
        const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));
        if(observe){const cdp=await context.newCDPSession(page),requests=new Map();await cdp.send('Network.enable');cdp.on('Network.requestWillBeSent',e=>requests.set(e.requestId,e.request.url));cdp.on('Network.responseReceivedExtraInfo',e=>{if(requests.get(e.requestId)?.includes('/images/'))imageStatuses.push(e.statusCode);});
            page.on('response',response=>{if(response.url().endsWith(path+'/live'))void response.json().then(data=>packets.push(...data.frames)).catch(()=>{});});}
        await page.goto(base+'/tablica.html?board='+board.id);await idle(page);await page.locator('#fitBoard').click();await page.waitForFunction(()=>document.querySelector('#boardImages img')?.naturalWidth>0);return page;}
    try{
        const t=await open(teacher),s=await open(student,true);
        assert.equal(await s.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches),true);assert.equal(await s.evaluate(()=>document.documentElement.dataset.boardTheme),'light');
        const start=await t.evaluate(()=>{const stage=Konva.stages[0],r=stage.container().getBoundingClientRect();return{x:r.x+stage.x()+3100*stage.scaleX(),y:r.y+stage.y()+500*stage.scaleY()};});
        await t.mouse.move(start.x,start.y);await t.mouse.down();
        for(let i=1;i<=180;i++)await t.mouse.move(start.x+i*1.6,start.y+Math.sin(i/9)*24);
        await s.waitForFunction(()=>Konva.stages[0].findOne('.peer-draft')?.findOne('Path')?.data().length>500);
        await new Promise(r=>setTimeout(r,200));const draftId=await s.evaluate(()=>Konva.stages[0].findOne('.peer-draft').getAttr('draftId'));
        await t.mouse.up();await idle(t);
        const saved=(await api(path)).changes.find(row=>row.id===draftId);assert.ok(saved.object.points.length>64);assert.equal(saved.object.pointsDelta,undefined);
        const data=await t.evaluate(id=>Konva.stages[0].findOne('#'+id).findOne('Path').data(),draftId);
        await s.waitForFunction(({id,data})=>Konva.stages[0].findOne('#'+id)?.findOne('Path')?.data()===data,{id:draftId,data});
        assert.ok(packets.some(frame=>frame.draft?.object?.pointsDelta),'Real live ink must use lossless integer deltas');
        for(let i=0;i<8;i++){await t.mouse.move(start.x+100+i*9,start.y+130);await new Promise(r=>setTimeout(r,90));}
        assert.ok(packets.some(frame=>frame.partial&&!Object.hasOwn(frame,'draft')),'Hover must not resend the completed stroke');
        assert.ok(packets.some(frame=>frame.unchanged),'Stationary peers must use acknowledgements');
        await s.reload();await idle(s);await s.waitForFunction(()=>document.querySelector('#boardImages img')?.naturalWidth>0);
        assert.ok(imageStatuses.includes(304),'Reopening a board must revalidate the cached image rather than downloading it again: '+imageStatuses);
        await s.locator('#toggleTheme').click();assert.equal(await s.evaluate(()=>document.documentElement.dataset.boardTheme),'dark');await s.reload();await idle(s);assert.equal(await s.evaluate(()=>document.documentElement.dataset.boardTheme),'dark');
        await s.locator('#toggleTheme').click();await s.screenshot({path:out+'/whiteboard-default-light-bandwidth.png',scale:'css'});
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,lightDefaultOnDarkSystem:true,explicitDarkChoicePreserved:true,identicalTeacherAndStudentInk:true,losslessLiveDeltas:true,noRepeatedCompletedStrokeOnHover:true,cachedImageStatuses:imageStatuses,errors},null,2));
    }catch(error){for(const [i,c] of contexts.entries())await c.pages()[0].screenshot({path:out+'/bandwidth-debug-'+i+'.png',scale:'css'});throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
