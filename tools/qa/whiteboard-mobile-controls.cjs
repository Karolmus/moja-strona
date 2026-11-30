// Touch checks use disposable localhost accounts and boards only.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
    async function api(account,path,data){const r=await fetch(base+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const result=await r.json();assert.ok(r.ok,JSON.stringify(result));return result;}
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const created=await api(admin,'/api/admin/teachers',{email:'mobile-teacher-'+suffix,display_name:'Karol Musioł'}),teacher=await login(created.teacher.email,created.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{email:'mobile-student-'+suffix,display_name:'Alicja Nowak'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Funkcja kwadratowa'})).board;
    await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Potęgi i pierwiastki'});
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    async function layout(page){
        const result=await page.evaluate(()=>{
            const scopes=['.board-header','.board-toolbar','.zoom-toolbar','.geometry-toolbar'];
            const visible=node=>node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden';
            const targets=scopes.flatMap(selector=>[...document.querySelector(selector).querySelectorAll('button,a')].filter(visible));
            const small=targets.filter(node=>{const box=node.getBoundingClientRect();return box.width<43.9||box.height<43.9;}).map(node=>({id:node.id,label:node.getAttribute('aria-label'),width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height}));
            const tight=[];
            for(const scope of ['.primary-tools','.zoom-toolbar','.palette','.history-tools','#drawingTools','.authoring-tools','.board-header-navigation','.board-header-right','.board-owner-actions']){
                const buttons=[...document.querySelector(scope).querySelectorAll('button,a,input[type=color]')].filter(visible);
                for(let i=0;i<buttons.length;i++)for(let j=i+1;j<buttons.length;j++){
                    const a=buttons[i].getBoundingClientRect(),b=buttons[j].getBoundingClientRect(),dx=Math.max(0,a.left-b.right,b.left-a.right),dy=Math.max(0,a.top-b.bottom,b.top-a.bottom);
                    if(Math.hypot(dx,dy)<7.9)tight.push({scope,a:buttons[i].id||buttons[i].getAttribute('aria-label'),b:buttons[j].id||buttons[j].getAttribute('aria-label'),gap:Math.hypot(dx,dy)});
                }
            }
            return {overflow:document.documentElement.scrollWidth>innerWidth,small,tight};
        });
        assert.deepEqual(result,{overflow:false,small:[],tight:[]},JSON.stringify(result));
    }
    try{
        for(const [role,account] of [['teacher',teacher],['student',student]]){
            const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});contexts.push(context);
            await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:account.token,email:account.user.email});
            const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(15000);
            await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();
            if(await page.locator('#geometryToolbar').isVisible())await page.locator('#toggleGeometry').tap();
            for(const width of [320,360,390,430,650]){
                await page.setViewportSize({width,height:844});await frame(page);await layout(page);
                await page.locator('[data-tool="hand"]').tap();assert.equal(await page.locator('[data-tool="hand"]').getAttribute('aria-pressed'),'true');
                await page.locator('[data-tool="pen"]').tap();assert.equal(await page.locator('[data-tool="pen"]').getAttribute('aria-pressed'),'true');
                if(width===390)await page.screenshot({path:out+`/whiteboard-mobile-${role}-compact.png`,scale:'css'});
                await page.locator('#moreToolsToggle').tap();await frame(page);await layout(page);
                await page.locator('[data-tool="eraser"]').tap();assert.equal(await page.locator('[data-tool="eraser"]').getAttribute('aria-pressed'),'true');
                await page.locator('[data-tool="erase"]').tap();assert.equal(await page.locator('[data-tool="erase"]').getAttribute('aria-pressed'),'true');
                await page.locator('[data-color="#dc2626"]').tap();assert.equal(await page.locator('[data-color="#dc2626"]').getAttribute('aria-pressed'),'true');
                if(width===390)await page.screenshot({path:out+`/whiteboard-mobile-${role}-expanded.png`,scale:'css'});
                await page.locator('#toggleGeometry').tap();await frame(page);
                assert.equal(await page.locator('#moreToolsToggle').getAttribute('aria-expanded'),'false');
                await layout(page);await page.locator('[data-tool="rect"]').tap();
                if(await page.locator('#geometryToolbar').isVisible()){
                    await page.locator('#toggleGeometry').tap();
                }
                await page.locator('#zoomValue').tap();await page.locator('#zoomOut').tap();assert.ok(await page.evaluate(()=>Konva.stages[0].scaleX()<1));
                await page.locator('#zoomValue').tap();assert.equal(await page.evaluate(()=>Konva.stages[0].scaleX()),1);
            }
            await page.setViewportSize({width:1280,height:900});await frame(page);assert.equal(await page.locator('[data-tool="pen"]').evaluate(node=>node.getBoundingClientRect().width),34);
            await page.setViewportSize({width:390,height:844});await frame(page);await page.locator('#boardLibraryButton').tap();await page.locator('#boardLibrary').waitFor();
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({roles:['teacher','student'],widths:[320,360,390,430,650],minimumTouchTarget:44,minimumGap:8,expandedTools:true,erasers:true,colors:true,figures:true,zoom:true,desktopUnchanged:true,backToLibrary:true,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
