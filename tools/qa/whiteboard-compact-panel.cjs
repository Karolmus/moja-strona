// Only disposable localhost accounts. Cursor pixels and responsive tool layout are checked together.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf',baseline=process.argv.includes('--baseline');
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Anna Nowak',email:'compact-panel-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    let pupil;
    for(let i=0;i<12;i++){
        const account=await api(teacher,'/api/admin/students',{display_name:['Aleksandra Kowalska','Jan Nowak','Maja Wiśniewska','Julia Kaczmarek'][i%4]+' '+(i+1),email:'compact-pupil-'+suffix+'-'+i});if(!i)pupil=account;
    }
    let board;
    for(const title of ['Funkcja liniowa - kontynuacja','Wzory skróconego mnożenia','Równania iloczynowe i wymierne','Funkcja kwadratowa i nierówności','Zajęcia 01.12.2026'])board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],metrics=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html?board='+board.id);await t.locator('#boardApp[data-pending="false"]').waitFor();await t.locator('#geometryToolbar').waitFor();
        for(const [width,height] of [[1920,1080],[1536,864],[1366,768],[1280,720],[1024,768],[900,900],[768,1024],[651,900],[650,900],[390,844],[320,800],[3840,2160]]){
            await t.setViewportSize({width,height});await frame(t);
            const layout=await t.evaluate(()=>{
                const header=document.querySelector('.board-header').getBoundingClientRect(),bar=document.querySelector('.board-toolbar').getBoundingClientRect(),geometry=document.querySelector('#geometryToolbar').getBoundingClientRect();
                const keys=['backToAccount','boardLibraryButton','copyStudentLink','boardSelect','newBoard','showStudentWork','shareBoard','exportPdf','boardStopwatch'];
                const boxes=keys.map(id=>({id,r:document.getElementById(id).getBoundingClientRect()})).filter(({r})=>r.width&&r.height);
                const overlaps=[];for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];if(Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left)>1&&Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top)>1)overlaps.push([a.id,b.id]);}
                const tools=[...document.querySelectorAll('.board-toolbar button,.geometry-toolbar button:not(.graph-preset),.graph-presets')].map(button=>button.getBoundingClientRect()).filter(r=>r.width&&r.height);
                return {width:innerWidth,height:innerHeight,header:header.height,toolbar:bar.height,geometry:geometry.height,covered:geometry.bottom,overflow:document.documentElement.scrollWidth>innerWidth,overlaps,
                    outside:tools.some(r=>r.left<0||r.right>innerWidth+1),minTool:Math.min(...tools.map(r=>Math.min(r.width,r.height)))};
            });
            metrics.push(layout);assert.equal(layout.overflow,false,JSON.stringify(layout));if(!baseline)assert.deepEqual(layout.overlaps,[],JSON.stringify(layout));assert.equal(layout.outside,false,JSON.stringify(layout));
            if(!baseline&&width>=1280){assert.ok(layout.header<=112,JSON.stringify(layout));assert.ok(layout.covered<=(width>=1366?225:270),JSON.stringify(layout));}
            if(!baseline&&width<=650)assert.ok(layout.minTool>=44,JSON.stringify(layout));
            if([1920,1366,390].includes(width))await t.screenshot({path:path.join(out,`whiteboard-panel-${baseline?'before':'after'}-${width}.png`),scale:'css'});
        }
        if(!baseline){
            await t.setViewportSize({width:1920,height:1080});await frame(t);await t.mouse.move(900,600);await t.locator('#localBoardCursor img[src$="pencil-cursor.svg"]').waitFor();
            await t.waitForFunction(()=>document.querySelector('#localBoardCursor img').naturalWidth===24);
            const pixels=await t.locator('#localBoardCursor img').evaluate(img=>{const c=document.createElement('canvas');c.width=c.height=24;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);return [...ctx.getImageData(12,12,1,1).data];});
            assert.deepEqual(pixels,[255,255,255,255]);
            const student=await login(pupil.student.email,pupil.temporary_password),s=await open(student);await s.goto(base+'/tablica.html?board='+board.id);await s.locator('#boardApp[data-pending="false"]').waitFor();
            await t.mouse.move(950,650);await s.locator('.peer-board-cursor img[src$="pencil-cursor.svg"]').waitFor();
            assert.equal(await s.locator('.peer-board-cursor img').first().evaluate(img=>getComputedStyle(img).opacity),'1');
            assert.equal(await s.locator('.peer-board-cursor span').first().evaluate(span=>getComputedStyle(span).opacity),'0.55');
            for(const page of [t,s]){
                await page.locator('[data-tool="pen"]').click();await page.mouse.click(600,600);await page.locator('#boardApp[data-pending="false"]').waitFor();
                await page.locator('[data-tool="hand"]').click();await page.locator('#boardLibraryButton').click();await page.locator('#boardLibrary').waitFor();
            }
        }
        assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,`whiteboard-panel-${baseline?'before':'after'}.json`),JSON.stringify(metrics,null,2));
        console.log(JSON.stringify({baseline,opaquePenCursor:!baseline,remotePenCursor:!baseline,responsive:true,metrics,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
