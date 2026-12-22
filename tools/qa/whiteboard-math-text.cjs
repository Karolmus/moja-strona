// Isolated localhost boards only; no production data is used.
const assert=require('node:assert/strict');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){const response=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})});assert.ok(response.ok);return response.json();}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    async function api(path,body){const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Podgląd: tekst matematyczny'})).board,path='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[],failures=[];
    async function open(account,mobile=false){
        const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:960},isMobile:mobile,hasTouch:mobile});contexts.push(context);
        await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:account.token,email:account.user.email});
        const page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',error=>errors.push(error.message));page.on('response',response=>{if(response.status()>=400&&!response.url().includes('fonts.googleapis'))failures.push([response.status(),response.url()]);});
        await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;
    }
    const ready=page=>page.waitForFunction(()=>window.MathfieldElement&&!document.querySelector('#textEditor').hasAttribute('aria-busy')&&document.activeElement?.id==='boardText');
    const value=page=>page.locator('#boardText').evaluate(field=>field.value);
    async function edit(page,record){
        await page.locator('[data-tool="select"]').click();
        await page.evaluate(id=>Konva.stages[0].findOne('#'+id).fire('dblclick',{evt:{button:0}},true),record.id);await ready(page);
    }
    try{
        const t=await open(teacher),s=await open(student);await t.bringToFront();await t.locator('[data-tool="text"]').click();
        const box=await t.locator('#boardCanvas').boundingBox();await t.mouse.click(600,box.y+300);await ready(t);
        const small=await t.locator('#boardText').boundingBox();await t.keyboard.type('1/2');assert.match(await value(t),/\\frac(?:\{1\}\{2\}|12)/);
        await t.keyboard.press('ArrowRight');await t.keyboard.type('+x^12');assert.match(await value(t),/x\^\{12\}/);
        await s.waitForFunction(()=>Konva.stages[0].findOne('.peer-text-preview')?.findOne('Image')?.width()>20);
        assert.equal((await api(path)).changes.length,0);assert.equal(await s.evaluate(()=>Boolean(window.MathfieldElement)),false);
        await t.screenshot({path:out+'/whiteboard-math-text-desktop.png',scale:'css'});
        await t.keyboard.press('ArrowRight');await t.keyboard.type('+a+b+c+d+e+f+g+h+i+j+k+l+m+n+o+p+q+r+s+t');
        const wide=await t.locator('#boardText').boundingBox();assert.ok(wide.width>small.width+100,JSON.stringify({small,wide}));
        await t.keyboard.press('Enter');await t.keyboard.type('y=3/4');
        const tall=await t.locator('#boardText').boundingBox();assert.ok(tall.height>wide.height+20,JSON.stringify({wide,tall,tex:await value(t)}));
        await t.keyboard.press('Control+Enter');await t.locator('#textEditor').waitFor({state:'hidden'});await t.locator('#boardApp[data-pending="false"]').waitFor();
        const saved=(await api(path)).changes.find(change=>change.object?.textMode);assert.ok(saved);assert.equal(saved.object.type,'formula');assert.match(saved.object.tex,/\\frac(?:\{1\}\{2\}|12)/);
        await s.locator('#boardImages img[data-type="formula"]').waitFor();await s.waitForFunction(()=>!Konva.stages[0].findOne('.peer-text-preview'));
        await edit(t,saved);assert.match(await value(t),/x\^\{12\}/);await t.keyboard.press('Escape');
        assert.deepEqual((await api(path)).changes.find(change=>change.id===saved.id).object,saved.object);
        await t.reload();await t.locator('#boardApp[data-pending="false"]').waitFor();await t.locator('#boardImages img[data-type="formula"]').waitFor();await edit(t,saved);
        await t.setViewportSize({width:390,height:844});await t.waitForTimeout(100);assert.equal(await t.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
        await t.screenshot({path:out+'/whiteboard-math-text-mobile.png',scale:'css'});await t.keyboard.press('Escape');
        await t.setViewportSize({width:1440,height:960});
        const literal=await t.evaluate(async()=>{try{const result=await DSWhiteboardMath.render(DSWhiteboardText.renderTex(DSWhiteboardText.fromText('Pole koła\n2/3 x^2 & 20% _ # $ ~ \\ { }')),24,'#202631');return {width:result.width,height:result.height};}catch(error){return {error:error.message};}});
        assert.ok(!literal.error,JSON.stringify(literal));
        await t.locator('[data-tool="text"]').click();const area=await t.locator('#boardCanvas').boundingBox();await t.mouse.click(180,area.y+420);await ready(t);
        await t.keyboard.type('Pole koła = ');assert.ok((await value(t)).includes('Pole'),await value(t));await t.keyboard.type('1/2');assert.match(await value(t),/\\frac(?:\{1\}\{2\}|12)/);
        await t.keyboard.press('Control+Enter');await t.locator('#textEditor').waitFor({state:'hidden'});await t.locator('#boardApp[data-pending="false"]').waitFor();
        const legacy=(await api(path+'/objects',{id:crypto.randomUUID(),op_id:crypto.randomUUID(),expected_version:0,object:{type:'text',x:200,y:650,text:'Stary tekst',fontSize:24,color:'#202631',stroke:2}})).change;
        await t.waitForFunction(id=>!!Konva.stages[0].findOne('#'+id),legacy.id);await edit(t,legacy);assert.ok((await value(t)).includes('Stary tekst'));
        await t.keyboard.press(process.platform==='darwin'?'Meta+a':'Control+a');await t.keyboard.type('y=1/3');await t.keyboard.press('Control+Enter');await t.locator('#textEditor').waitFor({state:'hidden'});await t.locator('#boardApp[data-pending="false"]').waitFor();
        const migrated=(await api(path)).changes.find(change=>change.id===legacy.id).object;assert.equal(migrated.textMode,true);assert.match(migrated.tex,/\\frac/);assert.ok(!migrated.tex.includes('Stary tekst'));
        const downloading=t.waitForEvent('download');await t.locator('#exportPdf').click();const pdf=await downloading;assert.match(pdf.suggestedFilename(),/\.pdf$/);await t.waitForFunction(()=>document.querySelector('#exportPdf').getAttribute('aria-busy')==='false');
        const mobile=await open(teacher,true);await mobile.locator('#moreToolsToggle').click();await mobile.locator('[data-tool="text"]').click();
        const canvas=await mobile.locator('#boardCanvas').boundingBox();await mobile.mouse.click(120,canvas.y+190);await ready(mobile);
        await mobile.waitForFunction(()=>window.mathVirtualKeyboard?.visible);
        await mobile.locator('.ML__keyboard.is-visible .MLK__keycap[aria-label="2"]:visible').first().click();
        assert.equal(await mobile.locator('#textEditor').isVisible(),true);assert.ok((await value(mobile)).includes('2'));
        await mobile.screenshot({path:out+'/whiteboard-math-text-touch.png',scale:'css'});
        await mobile.evaluate(()=>window.mathVirtualKeyboard.hide());await mobile.keyboard.press('Escape');
        assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,fraction:true,exponent:true,autoWidth:true,autoHeight:true,liveStudent:true,persistentEditable:true,cancelPreserves:true,localFonts:true,mobile:true,errors}));
    }catch(error){for(const context of contexts)for(const page of context.pages())console.error(await page.evaluate(()=>({pending:document.querySelector('#boardApp')?.dataset.pending,textHidden:document.querySelector('#textEditor')?.hidden,tex:document.querySelector('#boardText')?.value,error:document.querySelector('#textError')?.textContent,toast:document.querySelector('#boardToast')?.textContent})));console.error(JSON.stringify({errors,failures}));throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
