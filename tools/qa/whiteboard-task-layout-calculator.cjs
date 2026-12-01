// Isolated localhost preview only; accounts and boards are disposable.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Karol Musioł',email:'layout-calculator-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password),pupils=[];
    for(const name of ['Aleksandra Kowalska','Jan Nowak','Maja Wiśniewska','Julia Kaczmarek','Antoni Wójcik','Zuzanna Kowalczyk'])pupils.push(await api(teacher,'/api/admin/students',{display_name:name,email:'layout-pupil-'+suffix+'-'+pupils.length}));
    let board;for(const title of ['Potęgi i pierwiastki','Logarytmy','Funkcje','Funkcja kwadratowa','Optymalizacja'])board=(await api(teacher,'/api/boards',{owner_id:pupils[0].student.id,title})).board;
    const student=await login(pupils[0].student.email,pupils[0].temporary_password);
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],metrics=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1920,height:1080},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    try{
        const t=await open(teacher);await t.goto(base+'/tablica.html?board='+board.id);await idle(t);
        const inputRange=(await api(teacher,'/api/boards/lessons/tasks?course=mp&lesson=10&section=praca_domowa')).tasks;
        await t.locator('#showLessons').click();await t.locator('#lessonNumber').selectOption('10');await t.locator('#lessonSection').selectOption('praca_domowa');
        await t.waitForFunction(()=>document.querySelector('#lessonFrom').options[0]?.value==='zd1.webp');await t.locator('#lessonTo').selectOption(inputRange[1].file);
        const response=t.waitForResponse(r=>r.url().endsWith('/lessons')&&r.request().method()==='POST');await t.locator('#loadLesson').click();const imported=await (await response).json();await idle(t);
        assert.ok(imported.changes.length>=4);let previous;
        for(const row of imported.changes){const value=row.object;assert.equal(value.width,1120);assert.equal(value.x,2940);if(value.type==='header'&&previous)assert.ok(Math.abs(value.y-previous.y-previous.height-504)<.01);previous=value;}
        const picture=imported.changes.find(row=>row.object.type==='image').object;
        await t.locator('#boardImages img').first().waitFor();await t.locator('#closeLessons').click();
        await t.locator('#insertCalculator').click();const calculator=t.locator('.shared-calculator');await calculator.waitFor();await idle(t);
        const keys=calculator.locator('.calculator-keys'),input=calculator.locator('.calculator-input'),result=calculator.locator('.calculator-result');
        assert.equal(await keys.getByRole('button',{name:'%',exact:true}).count(),1);assert.equal(await keys.getByRole('button',{name:'√',exact:true}).count(),1);
        for(const name of ['x²','^','(',')'])assert.equal(await keys.getByRole('button',{name,exact:true}).count(),0);
        async function expectResult(text){await result.filter({hasText:new RegExp('^'+text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')}).waitFor();await idle(t);}
        for(const [text,key,wanted] of [['81','√','9'],['10','%','0,1'],['200+10','%','220'],['200-10','%','180'],['200*10','%','20'],['200/10','%','2000'],['2+81','√','11']]){
            await input.fill(text);await keys.getByRole('button',{name:key,exact:true}).click();await expectResult(wanted);
        }
        await input.fill('2+3');await keys.getByRole('button',{name:'=',exact:true}).click();await expectResult('5');
        for(const name of ['×','2','='])await keys.getByRole('button',{name,exact:true}).click();await expectResult('10');
        await keys.getByRole('button',{name:'8',exact:true}).click();await keys.getByRole('button',{name:'1',exact:true}).click();await keys.getByRole('button',{name:'√',exact:true}).click();await expectResult('9');
        await input.fill('1,25+0,75');await input.press('Enter');await expectResult('2');
        const s=await open(student);await s.goto(base+'/tablica.html?board='+board.id);await idle(s);await s.locator('.shared-calculator .calculator-result').filter({hasText:'2'}).waitFor();
        for(const [page,role] of [[t,'teacher'],[s,'student']]){
            for(const [width,height] of [[1920,1080],[1366,768],[1280,720],[1024,768],[768,1024],[390,844],[320,800]]){
                await page.setViewportSize({width,height});await frame(page);
                const layout=await page.evaluate(()=>{
                    const header=document.querySelector('.board-header').getBoundingClientRect(),students=document.querySelector('#studentList').getBoundingClientRect(),tabs=document.querySelector('#boardTabs').getBoundingClientRect();
                    const ids=['boardLibraryButton','boardSelect','copyStudentLink','newBoard','showStudentWork','participants','shareBoard','exportPdf','boardStopwatch','boardClock'];
                    const boxes=ids.map(id=>({id,r:document.getElementById(id).getBoundingClientRect()})).filter(({r})=>r.width&&r.height),overlaps=[];
                    for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],b=boxes[j];if(Math.min(a.r.right,b.r.right)-Math.max(a.r.left,b.r.left)>1&&Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.top,b.r.top)>1)overlaps.push([a.id,b.id]);}
                    const solid=document.querySelector('[data-line-style="solid"]');return {width:innerWidth,headerHeight:header.height,overflow:document.documentElement.scrollWidth>innerWidth,overlaps,studentsBeforeTabs:students.height===0||students.bottom<=tabs.top+1,adjacentLines:solid.nextElementSibling.dataset.lineStyle==='dashed'};
                });metrics.push({role,...layout});assert.equal(layout.overflow,false,JSON.stringify(layout));assert.deepEqual(layout.overlaps,[],JSON.stringify(layout));assert.equal(layout.studentsBeforeTabs,true);assert.equal(layout.adjacentLines,true);
                if(role==='teacher'&&width>=1280)assert.ok(layout.headerHeight<=112,JSON.stringify(layout));
                if([1366,390].includes(width))await page.screenshot({path:path.join(out,`whiteboard-header-basic-calculator-${role}-${width}.png`),scale:'css'});
            }
        }
        await t.setViewportSize({width:1920,height:1080});await frame(t);await t.reload();await idle(t);await t.locator('.shared-calculator .calculator-result').filter({hasText:'2'}).waitFor();
        assert.deepEqual(errors,[]);console.log(JSON.stringify({taskWidthSquares:40,gapSquares:18,centered:true,sourceImage:picture.imageId,basicKeys:true,percent:true,squareRootWithoutBrackets:true,continuesFromResult:true,sharedResult:true,retainedAfterReload:true,headerResponsive:true,metrics,errors},null,2));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
