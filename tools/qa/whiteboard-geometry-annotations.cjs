// Disposable local boards only; inspect the actual Konva text and marker rendering.
const assert=require('node:assert/strict');
const G=require('../../static/whiteboard-geometry.js');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Kontrola oznaczeń geometrycznych'})).board,path='/api/boards/'+board.id;
    const examples=[['triangle',240,180],['right-triangle',240,180],['trapezoid',240,180],['right-trapezoid',240,180],['diamond',240,180],['parallelogram',240,180],['square',200,200],['plane',240,180],['circle',200,200],['cylinder',240,180],['cone',240,180],['sphere',200,200],['trapezoid',80,240],['cone',80,240],['cylinder',280,80],['sector',240,240]];
    const ids=[];
    for(const [index,[shape,width,height]] of examples.entries()){
        const value={type:'diagram',shape,x:2700+index%4*330,y:200+Math.floor(index/4)*290,width,height,color:'#202631',stroke:2,
            ...(G.heightShapes.includes(shape)||['cone','cylinder'].includes(shape)?{showHeight:true}:{}),
            ...(['circle','cone','cylinder','sphere'].includes(shape)?{showRadius:true}:{}),...(shape==='sector'?{sectorAngle:90,showAngle:true}:{})};
        // Circles use the existing ellipse object type, not a new server-side shape.
        if(shape==='circle'){value.type='ellipse';delete value.shape;}
        const record=(await api(path+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:value})).change;ids.push(record.id);
    }
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(account){const context=await browser.newContext({viewport:{width:1920,height:1500}});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(ids=>ids.every(id=>!!window.Konva?.stages[0]?.findOne('#'+id)),ids);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;}
    try{
        const t=await open(teacher),s=await open(student);await t.locator('[data-tool="hand"]').click();await t.locator('#fitBoard').click();
        const inspect=page=>page.evaluate(ids=>ids.map(id=>{
            const root=Konva.stages[0].findOne('#'+id),labels=root.find('.geometry-label').map(node=>({text:node.text(),box:Object.fromEntries(Object.entries(node.getClientRect({relativeTo:root})).map(([key,value])=>[key,Math.round(value*1000)/1000])),fontSize:node.fontSize()}));
            return {id,labels,arcs:root.find('.angle-arc').length,dots:root.find('.right-angle-dot').length};
        }),ids);
        const rendered=await inspect(t);assert.ok(rendered.every(item=>item.labels.length));assert.equal(rendered[1].arcs,1);assert.equal(rendered[1].dots,1);assert.equal(rendered[3].arcs,2);assert.equal(rendered[9].dots,1);assert.equal(rendered[10].dots,1);assert.equal(rendered[15].dots,1);
        assert.deepEqual(await inspect(s),rendered);
        await t.screenshot({path:out+'/whiteboard-geometry-annotations-desktop.png',scale:'css'});
        await t.locator('#toggleTheme').click();await t.screenshot({path:out+'/whiteboard-geometry-annotations-dark.png',scale:'css'});await t.locator('#toggleTheme').click();
        await s.setViewportSize({width:390,height:844});await s.locator('#fitBoard').click();assert.equal(await s.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await s.screenshot({path:out+'/whiteboard-geometry-annotations-mobile.png',scale:'css'});
        await t.reload();await t.waitForFunction(ids=>ids.every(id=>!!window.Konva?.stages[0]?.findOne('#'+id)),ids);assert.deepEqual(await inspect(t),rendered);
        const download=t.waitForEvent('download');await t.locator('#exportPdf').click();assert.match((await download).suggestedFilename(),/\.pdf$/);await t.waitForFunction(()=>document.querySelector('#exportPdf').getAttribute('aria-busy')==='false');
        assert.deepEqual(errors,[]);console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,figures:examples.length,actualLabels:true,quarterCirclesAndDots:true,teacherStudentMatch:true,dark:true,mobile:true,reload:true,pdf:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
