// Isolated localhost preview accounts and boards only.
const assert=require('node:assert/strict'),{randomBytes}=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(route,body){const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Podgląd: wysokości i arkusze'})).board,route='/api/boards/'+board.id;
    const shapes=[{type:'diagram',shape:'triangle'},{type:'rect',diagonal:true},{type:'diagram',shape:'trapezoid',vertices:[.12,.1,.76,.15,.98,.85,.02,.94]}],ids=[];
    for(const [i,shape] of shapes.entries()){
        const id=randomBytes(16).toString('hex');ids.push(id);
        await api(route+'/objects',{id,op_id:randomBytes(16).toString('hex'),expected_version:0,object:{...shape,x:2800+i*320,y:280,width:260,height:200,color:'#202631',stroke:2}});
    }
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(account,viewport){
        const context=await browser.newContext({viewport});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));
        await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;
    }
    async function saved(page){await page.locator('#boardApp[data-pending="false"]').waitFor();}
    async function select(page,id){
        const point=await page.evaluate(id=>{const stage=Konva.stages[0],edge=stage.findOne('#'+id).findOne('Line'),points=edge.points(),p=edge.getAbsoluteTransform().point({x:(points[0]+points[2])/2,y:(points[1]+points[3])/2}),r=document.querySelector('#boardCanvas').getBoundingClientRect();return {x:r.x+p.x,y:r.y+p.y};},id);
        await page.locator('[data-tool="select"]').click();await page.mouse.click(point.x,point.y);await page.locator('#solidSettings').waitFor();
    }
    async function heightVisible(page,id){await page.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('Text').some(node=>node.text()==='h'),id);}
    try{
        const page=await open(teacher,{width:1440,height:900});await page.locator('#fitBoard').click();
        await select(page,ids[0]);await page.locator('#solidHeight').check();await saved(page);
        assert.equal((await api(route)).changes.find(c=>c.id===ids[0]).object.showHeight,true);
        await page.locator('#solidHeight').uncheck();await saved(page);await page.locator('#undoBoard').click();await saved(page);
        await heightVisible(page,ids[0]);
        for(const id of ids.slice(1)){await select(page,id);await page.locator('#solidHeight').check();await saved(page);await heightVisible(page,id);}
        await page.screenshot({path:out+'/whiteboard-heights-desktop.png',scale:'css'});
        const pupil=await open(student,{width:1280,height:800});await pupil.locator('#fitBoard').click();
        for(const id of ids)await heightVisible(pupil,id);
        assert.equal(await pupil.locator('#showLessons').isVisible(),false);assert.equal(await pupil.locator('#showExams').isVisible(),false);
        await pupil.reload();for(const id of ids)await heightVisible(pupil,id);await pupil.close();
        await page.locator('#showExams').click();await page.locator('#loadLesson:not([disabled])').waitFor();
        assert.equal(await page.locator('#materialSource').inputValue(),'exam');assert.equal(await page.locator('#showExams').getAttribute('aria-expanded'),'true');
        await page.locator('#chooseMaterialPoint').click();assert.equal(await page.locator('#showExams').getAttribute('aria-expanded'),'false');
        await page.mouse.click(800,650);assert.equal(await page.locator('#showExams').getAttribute('aria-expanded'),'true');
        await page.locator('#resetMaterialPoint').click();await page.locator('#examLevel').selectOption('egzamin_osmoklasisty');await page.locator('#loadLesson:not([disabled])').waitFor();
        const first=await page.locator('#examFrom').inputValue();await page.locator('#examTo').selectOption(first);
        const response=page.waitForResponse(r=>r.url()===base+route+'/exam-tasks'&&r.request().method()==='POST');await page.locator('#loadLesson').click();const imported=await (await response).json();
        assert.equal(imported.changes.filter(c=>c.object.type==='header').length,1);assert.ok(imported.changes.some(c=>c.object.type==='image'));
        await page.locator('#showLessons').click();await page.locator('#loadLesson:not([disabled])').waitFor();
        assert.equal(await page.locator('#materialSource').inputValue(),'lesson');assert.equal(await page.locator('#showLessons').getAttribute('aria-expanded'),'true');assert.equal(await page.locator('#showExams').getAttribute('aria-expanded'),'false');
        await page.locator('#showExams').click();await page.locator('#loadLesson:not([disabled])').waitFor();await page.locator('#closeLessons').click();
        for(const width of [1920,1280,716,390,320]){
            await page.setViewportSize({width,height:900});
            if(width<=650)await page.locator('#moreToolsToggle').click();
            for(const [id,label] of [['showLessons','LEKCJE'],['showExams','EGZ']]){
                const button=page.locator('#'+id);assert.ok(await button.isVisible());assert.equal((await button.innerText()).trim(),label);
                const box=await button.boundingBox();assert.ok(box.width>=44&&box.x>=0&&box.x+box.width<=width);
            }
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            if(width===390){await page.locator('#showExams').scrollIntoViewIfNeeded();await page.screenshot({path:out+'/whiteboard-material-buttons-mobile.png',scale:'css'});}
            if(width<=650)await page.locator('#moreToolsToggle').click();
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,heightsPersist:true,undo:true,studentSeesHeights:true,separateButtons:true,eoExamImport:true,pointPickerAria:true,responsive:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
