// Only disposable localhost accounts, objects and uploads are created.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(response.status,200);return response.json();}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password');
    async function api(session,route,body){const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Figury QA',email:'figure-tutor-'+Date.now()}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{email:'figure-pupil-'+Date.now(),display_name:'Uczeń figury QA',level:'matura_podstawowa'}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Edycja figur i dodatki'})).board,route='/api/boards/'+board.id;
    const put=async object=>(await api(teacher,route+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object})).change;
    const figure=(shape,x,y,width=224,height=196)=>({type:'diagram',shape,x,y,width,height,color:'#202631',stroke:3});
    const triangle=await put(figure('triangle',3000,280)),square=await put(figure('square',3400,280,196,196)),cone=await put(figure('cone',3300,650,224,252)),cube=await put(figure('cube',3650,650,224,224));
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor(),frame=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    async function open(session,mobile=false){const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1920,height:1300},hasTouch:mobile});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/tablica.html?board='+board.id);await idle(page);return page;}
    const saved=async()=>new Map((await api(teacher,route)).changes.filter(row=>row.object).map(row=>[row.id,row.object]));
    async function clickFigure(page,key){const p=await page.evaluate(key=>{const stage=Konva.stages[0],node=stage.findOne('#'+key),line=node.find('Line')[0],points=line.points(),p=node.getAbsoluteTransform().point({x:(points[0]+points[2])/2,y:(points[1]+points[3])/2}),rect=stage.container().getBoundingClientRect();return{x:rect.left+p.x,y:rect.top+p.y};},key);await page.mouse.click(p.x,p.y);await frame(page);}
    try{
        const t=await open(teacher),s=await open(student,true);await t.locator('#fitBoard').click();await frame(t);await t.locator('[data-tool="select"]').click();await clickFigure(t,triangle.id);
        assert.equal(await t.evaluate(()=>Konva.stages[0].findOne('.vertex-handles').getChildren().length),3);
        const p=await t.evaluate(()=>{const stage=Konva.stages[0],point=stage.findOne('.vertex-handles').getChildren()[0].getAbsolutePosition(),rect=stage.container().getBoundingClientRect();return{x:point.x+rect.x,y:point.y+rect.y};});
        await t.mouse.move(p.x,p.y);await t.mouse.down();await t.mouse.move(p.x+80,p.y+45,{steps:12});await t.mouse.up();await idle(t);
        let current=await saved();assert.equal(current.get(triangle.id).vertices.length,6);assert.notEqual(current.get(triangle.id).vertices[0],.5);
        const reshaped=current.get(triangle.id);await s.waitForFunction(({id,x})=>Konva.stages[0].findOne('#'+id)?.x()===x,{id:triangle.id,x:reshaped.x});
        await t.locator('#strokeWidth').evaluate(input=>{input.value='5';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});await idle(t);assert.equal((await saved()).get(triangle.id).stroke,8);
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('Line')[0]?.strokeWidth()===8,triangle.id);
        await t.locator('#undoBoard').click();await idle(t);assert.equal((await saved()).get(triangle.id).stroke,3);
        await t.locator('#undoBoard').click();await idle(t);assert.equal((await saved()).get(triangle.id).vertices,undefined);
        await t.locator('#redoBoard').click();await idle(t);await t.locator('#redoBoard').click();await idle(t);
        await clickFigure(t,square.id);assert.equal(await t.evaluate(()=>Konva.stages[0].findOne('.vertex-handles').visible()),false);
        await clickFigure(t,cone.id);await t.locator('#solidSettings').waitFor();await t.locator('#solidRadius').check();await idle(t);
        let value=(await saved()).get(cone.id);assert.equal(value.showRadius,true);assert.equal(value.showHeight,undefined);
        await t.locator('#solidHeight').check();await idle(t);assert.equal((await saved()).get(cone.id).showHeight,true);
        await t.screenshot({path:path.join(out,'whiteboard-solid-annotations.png'),scale:'css'});await t.locator('#solidRadius').uncheck();await idle(t);
        assert.equal((await saved()).get(cone.id).showRadius,false);assert.equal((await saved()).get(cone.id).showHeight,true);
        await clickFigure(t,cube.id);await t.locator('#solidDiagonal').check();await idle(t);assert.equal((await saved()).get(cube.id).diagonal,true);
        assert.equal(await t.locator('[data-tool="vector"]').count(),1);await t.locator('[data-trig="sin"]').click();await idle(t);await t.locator('#graphEditor').waitFor();
        current=await saved();const sin=[...current].find(([,v])=>v.expression==='sin(x)');assert.ok(sin);assert.equal(sin[1].height,224);assert.equal(sin[1].xStep,.25);assert.equal(sin[1].yStep,.25);assert.equal(sin[1].xUnit,'pi');await t.locator('[data-cancel-editor="graph"]').click();
        await t.locator('#strokeWidth').evaluate(input=>{input.value='3';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});await idle(t);
        assert.equal((await saved()).get(sin[0]).stroke,4);await t.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('.function-curve Line').every(line=>line.strokeWidth()===4),sin[0]);
        await t.locator('#undoBoard').click();await idle(t);
        await t.locator('[data-trig="cot"]').click();await idle(t);await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),'cot');await t.locator('[data-cancel-editor="graph"]').click();
        const cot=[...(await saved())].find(([,v])=>v.expression==='cot(x)');await t.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.find('.vertical-asymptote').length>0,cot[0]);
        await t.locator('[data-polynomial="polynomial"]').click();await idle(t);await t.locator('#graphEditor').waitFor();assert.equal(await t.locator('#graphMode').inputValue(),'polynomial');
        await t.locator('#graphA').fill('1; 0; -2; 1');await t.locator('#submitGraph').click();await idle(t);await t.locator('#graphEditor').waitFor({state:'hidden'});
        const poly=[...(await saved())].find(([,v])=>v.expression==='(1)*x^3+(0)*x^2+(-2)*x^1+(1)*x^0');assert.ok(poly);
        await t.locator('#toggleExtras').click();await t.locator('#extrasPanel').waitFor();for(const id of ['showSheets','insertCalculator','showLessons','insertPhonePhoto'])assert.equal(await t.locator('#'+id).isVisible(),true);
        await t.screenshot({path:path.join(out,'whiteboard-extras.png'),scale:'css'});await t.locator('#closeExtras').click();
        await s.locator('#moreToolsToggle').click();await s.locator('#toggleExtras').click();await s.locator('#extrasPanel').waitFor();assert.equal(await s.locator('#showLessons').isVisible(),false);assert.equal(await s.locator('#showSheets').isVisible(),false);
        const chooser=s.waitForEvent('filechooser');await s.locator('#insertPhonePhoto').click();await (await chooser).setFiles({name:'zadanie-telefon.png',mimeType:'image/png',buffer:fs.readFileSync('img/logo3.png')});
        await s.waitForFunction(()=>document.querySelector('#boardApp').dataset.pending==='false'&&Konva.stages[0].find('Group').some(node=>node.getAttr('boardType')==='image'));
        assert.equal([...(await saved()).values()].filter(v=>v.type==='image').length,1);await t.waitForFunction(()=>Konva.stages[0].find('Group').some(node=>node.getAttr('boardType')==='image'));
        assert.equal(await s.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await s.locator('#moreToolsToggle').click();await s.locator('#toggleExtras').click();await s.screenshot({path:path.join(out,'whiteboard-student-phone-photo.png'),scale:'css'});
        await t.reload();await idle(t);assert.equal((await saved()).get(triangle.id).vertices.length,6);await t.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id),triangle.id);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,vertexDrag:true,fixedFiguresUnchanged:true,strokeWidth:true,undoRedo:true,independentRadiusHeight:true,spaceDiagonal:true,vector:true,sineUnitRange:true,cotangent:true,polynomial:true,extras:true,studentPhonePhoto:true,collaborative:true,mobile:true,errors},null,2));
    }catch(error){const page=contexts[0]?.pages()[0];if(page){console.error(await page.evaluate(()=>({toast:document.querySelector('#boardToast').textContent,pending:document.querySelector('#boardApp').dataset.pending,error:document.querySelector('#graphError').textContent})));await page.screenshot({path:path.join(out,'whiteboard-figure-debug.png'),scale:'css'});}throw error;
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
