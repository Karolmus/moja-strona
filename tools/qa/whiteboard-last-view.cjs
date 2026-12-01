// Disposable localhost accounts and boards only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Anna Nowak',email:'last-view-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Alicja Nowak',email:'last-view-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const large=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Funkcja kwadratowa - dłuższa tablica'})).board,small=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Krótsza tablica'})).board;
    let latest;for(const [board,count] of [[large,72],[small,3]])for(let i=0;i<count;i++){
        const row=await api(teacher,`/api/boards/${board.id}/objects`,{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'text',x:1000,y:100+i*400,width:600,fontSize:24,color:'#202631',text:`Notatka ${i+1}: f(x) = x² - 4`}});
        if(board===large)latest=row.change.id;
    }
    const link=(await api(teacher,`/api/boards/students/${pupil.student.id}/access-link`,{})).token;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session,fragment=''){
        const context=await browser.newContext({viewport:{width:1366,height:900},deviceScaleFactor:1});contexts.push(context);
        if(session)await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});
        const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/tablica.html?board='+large.id+fragment);await ready(page,large.id,72);return page;
    }
    async function ready(page,id,count){await page.waitForFunction(({id,count})=>document.querySelector('#boardSelect').value===id&&document.querySelector('#boardApp').dataset.pending==='false'&&Konva.stages[0]?.find('Group').filter(n=>n.getAttr('boardType')==='text').length===count,{id,count});}
    const capture=page=>page.evaluate(()=>{
        const s=Konva.stages[0],bar=document.querySelector('.board-toolbar'),geometry=document.querySelector('#geometryToolbar'),workspace=document.querySelector('#workspace'),side=innerWidth>=761&&workspace.dataset.geometryDock==='side';
        const top=Math.max(bar.offsetTop+bar.offsetHeight,document.querySelector('#boardApp').dataset.role!=='student'&&!geometry.hidden&&!side?geometry.offsetTop+geometry.offsetHeight:0)+18,left=side&&!geometry.hidden?geometry.offsetLeft+geometry.offsetWidth+12:0;
        return DSWhiteboardView.capture(s.position(),s.scaleX(),{width:s.width(),left,top});
    });
    const close=(actual,expected)=>{for(const key of ['x','y','scale'])assert.ok(Math.abs(actual[key]-expected[key])<.01,JSON.stringify({actual,expected,key}));};
    async function pan(page,dx,dy){await page.evaluate(({dx,dy})=>Konva.stages[0].fire('wheel',{evt:new WheelEvent('wheel',{deltaX:dx,deltaY:dy,cancelable:true})}),{dx,dy});}
    async function saved(page,userId,id,expected){await page.waitForFunction(({key,expected})=>{const value=JSON.parse(localStorage.getItem(key));return value&&['x','y','scale'].every(k=>Math.abs(value[k]-expected[k])<.01);},{key:`ds-whiteboard-view:v1:${userId}:${id}`,expected});}
    try{
        const t=await open(teacher);assert.equal(await t.evaluate(id=>Konva.stages[0].findOne('#'+id).isVisible(),latest),true);
        await t.locator('#toggleGeometry').click();await t.locator('#zoomOut').click();await pan(t,200,-6500);const a=await capture(t);await saved(t,teacher.user.id,large.id,a);
        await t.reload();await ready(t,large.id,72);close(await capture(t),a);await t.screenshot({path:path.join(out,'whiteboard-restored-work-area.png'),scale:'css'});
        await t.locator(`[data-board-tab="${small.id}"]`).click();await ready(t,small.id,3);await t.locator('#zoomIn').click();await pan(t,-100,-150);const b=await capture(t);
        await t.locator(`[data-board-tab="${large.id}"]`).click();await ready(t,large.id,72);close(await capture(t),a);
        await t.locator(`[data-board-tab="${small.id}"]`).click();await ready(t,small.id,3);close(await capture(t),b);
        await t.locator('#boardLibraryButton').click();await t.locator('#boardLibrary').waitFor();await t.goto(base+'/tablica.html?board='+small.id);await ready(t,small.id,3);close(await capture(t),b);
        await pan(t,17,123);const quick=await capture(t);await t.goto(base+'/index.html');await t.goto(base+'/tablica.html?board='+small.id);await ready(t,small.id,3);close(await capture(t),quick);
        const s=await open(student);await s.locator('#zoomOut').click();await pan(s,35,-1700);const studentView=await capture(s);await saved(s,student.user.id,large.id,studentView);
        await s.reload();await ready(s,large.id,72);close(await capture(s),studentView);assert.equal(await s.locator('#followTeacher').getAttribute('aria-pressed'),'false');
        await t.goto(base+'/tablica.html?board='+large.id);await ready(t,large.id,72);close(await capture(t),a);
        const g=await open(null,'#access='+link);await g.locator('#zoomOut').click();await pan(g,0,-900);const guestView=await capture(g);await saved(g,student.user.id,large.id,guestView);await g.reload();await ready(g,large.id,72);close(await capture(g),guestView);
        await saved(t,teacher.user.id,large.id,a);const mobile=await t.context().newPage();mobile.on('pageerror',error=>errors.push(error.message));
        await mobile.setViewportSize({width:390,height:844});await mobile.goto(base+'/tablica.html?board='+large.id);await ready(mobile,large.id,72);close(await capture(mobile),a);assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await mobile.screenshot({path:path.join(out,'whiteboard-restored-mobile-work-area.png'),scale:'css'});
        await mobile.evaluate(({userId,id})=>localStorage.setItem(`ds-whiteboard-view:v1:${userId}:${id}`,'{broken'),{userId:teacher.user.id,id:large.id});await mobile.reload();await ready(mobile,large.id,72);assert.equal(await mobile.evaluate(id=>Konva.stages[0].findOne('#'+id).isVisible(),latest),true);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({latestNotesOnFirstVisit:true,largeBoardReload:true,smallBoardAndSwitching:true,calendarReturn:true,exitBeforeDebounce:true,studentViewIndependent:true,studentLinkReload:true,zoomRestored:true,mobileSameWorkArea:true,corruptStorageSafe:true,errors},null,2));
    }catch(error){const page=contexts[0]?.pages().at(-1);if(page){console.error(await page.evaluate(()=>({url:location.href,pending:document.querySelector('#boardApp')?.dataset.pending,stage:Konva.stages[0]?.getAttrs(),gate:document.querySelector('#accessGate')?.textContent})));await page.screenshot({path:path.join(out,'whiteboard-last-view-debug.png'),scale:'css'});}throw error;
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
