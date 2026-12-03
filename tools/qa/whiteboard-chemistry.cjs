// Only disposable localhost users, boards and objects are used.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const C=require('../../static/whiteboard-chemistry.js');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){return fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})}).then(r=>r.json());}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');assert.ok(teacher.token&&student.token);
    const api=async(route,body)=>{const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;};
    const board=(await api('/api/boards',{owner_id:student.user.id,title:'Szablony chemiczne'})).board,route='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    const idle=p=>p.locator('#boardApp[data-pending="false"]').waitFor(),frame=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    async function open(session,mobile=false){const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1440,height:1100},hasTouch:mobile});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','true');localStorage.setItem('dsBoardTheme','light');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/tablica.html?board='+board.id);await idle(page);return page;}
    const saved=async()=>new Map((await api(route)).changes.filter(r=>r.object).map(r=>[r.id,r.object]));
    async function selectLine(page,id){await page.locator('[data-tool="select"]').click();const p=await page.evaluate(id=>{const stage=Konva.stages[0],node=stage.findOne('#'+id),points=node.find('Line')[0].points(),p=node.getAbsoluteTransform().point({x:(points[0]+points[2])/2,y:(points[1]+points[3])/2}),r=stage.container().getBoundingClientRect();return{x:r.x+p.x,y:r.y+p.y};},id);await page.mouse.click(p.x,p.y);await frame(page);return p;}
    try{
        const t=await open(teacher),s=await open(student,true);assert.equal(await t.locator('#geometryToolbar').isVisible(),true);await t.locator('#toggleChemistry').click();
        const total=C.templates.length;
        assert.equal(await t.locator('#geometryToolbar').isVisible(),false);assert.equal(await t.locator('.chemical-template').count(),total);
        const a=await t.locator('#toggleGeometry').boundingBox(),b=await t.locator('#toggleChemistry').boundingBox();assert.ok(b.x>=a.x+a.width&&b.x-a.x-a.width<12);
        await t.locator('#chemistryCarbons').fill('2');assert.equal(await t.locator('[data-chemical="chem-branched"]').isDisabled(),true);await t.locator('#chemistryCarbons').fill('13');assert.equal(await t.locator('[data-chemical="chem-chain"]').isDisabled(),true);await t.locator('#chemistryCarbons').fill('8');
        await t.screenshot({path:out+'/whiteboard-chemistry-panel-light.png',scale:'css'});
        for(const definition of C.templates){
            if(definition.glass&&!await t.locator('#chemistryGlass').isVisible())await t.locator('#chemistryGlassTab').click();
            await t.locator(`[data-chemical="${definition.id}"]`).click();await idle(t);
        }
        await t.screenshot({path:out+'/whiteboard-chemistry-glass-light.png',scale:'css'});
        let current=await saved();assert.equal(current.size,total);const byShape=new Map([...current].map(([key,v])=>[v.shape,{id:key,value:v}]));
        for(const definition of C.templates){const entry=byShape.get(definition.id);assert.ok(entry);assert.equal(entry.value.stroke,2);if(definition.chain)assert.equal(entry.value.carbons,8);
            const count=await t.evaluate(id=>{const node=Konva.stages[0].findOne('#'+id);return node.find('Line').length+node.find('Ellipse').length;},entry.id);assert.equal(count,C.primitives(definition.id,entry.value.width,entry.value.height,entry.value).length);}
        await s.waitForFunction(count=>Konva.stages[0].find('Group').filter(n=>n.getAttr('boardType')==='diagram').length===count,total);
        const data=(await api(route)).board;assert.equal(data.image_bytes,0);assert.ok(data.storage_bytes<10000);
        await t.locator('#closeChemistry').click();assert.equal(await t.locator('#geometryToolbar').isVisible(),true);await t.locator('#toggleGeometry').click();await t.locator('#fitBoard').click();await frame(t);
        const benzene=byShape.get('chem-benzene'),point=await selectLine(t,benzene.id);
        assert.deepEqual(await t.evaluate(()=>Konva.stages[0].findOne('Transformer').enabledAnchors()),['top-left','top-right','bottom-left','bottom-right']);
        assert.equal(await t.evaluate(()=>Konva.stages[0].findOne('.vertex-handles').visible()),false);
        await t.mouse.move(point.x,point.y);await t.mouse.down();await t.mouse.move(point.x+35,point.y+25,{steps:10});await t.mouse.up();await idle(t);assert.notEqual((await saved()).get(benzene.id).x,benzene.value.x);
        await t.locator('#undoBoard').click();await idle(t);assert.equal((await saved()).get(benzene.id).x,benzene.value.x);
        await t.locator('.quick-color[data-color="#dc2626"]').click();await idle(t);assert.equal((await saved()).get(benzene.id).color,'#dc2626');
        await t.locator('#strokeWidth').evaluate(input=>{input.value='5';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});await idle(t);assert.equal((await saved()).get(benzene.id).stroke,8);
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id).find('Line')[0].strokeWidth()===8,benzene.id);
        const rotation=await t.evaluate(()=>{const stage=Konva.stages[0],tr=stage.findOne('Transformer'),p=tr.findOne('.rotater').getAbsolutePosition(),box=tr.nodes()[0].getClientRect(),r=stage.container().getBoundingClientRect();return{x:r.x+p.x,y:r.y+p.y,cx:r.x+box.x+box.width/2,cy:r.y+box.y+box.height/2};});
        const dx=rotation.x-rotation.cx,dy=rotation.y-rotation.cy;await t.mouse.move(rotation.x,rotation.y);await t.mouse.down();await t.mouse.move(rotation.cx+dx*Math.cos(Math.PI/4)-dy*Math.sin(Math.PI/4),rotation.cy+dx*Math.sin(Math.PI/4)+dy*Math.cos(Math.PI/4),{steps:12});await t.mouse.up();await idle(t);assert.ok(Math.abs((await saved()).get(benzene.id).rotation)>10);
        await t.locator('#toggleChemistry').click();await t.locator('#chemistryIsotopesTab').click();
        await t.locator('#isotopeMass').fill('5');assert.equal(await t.locator('#insertIsotope').isDisabled(),true);assert.ok((await t.locator('#isotopeError').textContent()).includes('nie mniejsza niż Z'));
        await t.locator('#isotopeSymbol').fill('X');assert.equal(await t.locator('#isotopeAtomic').inputValue(),'');assert.equal(await t.locator('#insertIsotope').isDisabled(),true);
        await t.locator('#isotopeSymbol').fill('u');await t.locator('#isotopeMass').fill('235');assert.equal(await t.locator('#isotopeAtomic').inputValue(),'92');
        await t.waitForFunction(()=>!document.querySelector('#insertIsotope').disabled&&document.querySelector('#isotopePreview img')?.naturalWidth>0);
        await t.screenshot({path:out+'/whiteboard-chemistry-isotope-light.png',scale:'css'});
        await t.locator('#insertIsotope').click();await idle(t);current=await saved();assert.equal(current.size,total+1);
        const isotope=[...current.values()].find(value=>value.type==='formula');assert.equal(isotope.tex,C.isotope('U',235).tex);
        assert.equal((await api(route)).board.image_bytes,0);
        await s.waitForFunction(()=>Konva.stages[0].find('Group').some(n=>n.getAttr('boardType')==='formula'));
        await t.locator('#toggleTheme').click();await t.screenshot({path:out+'/whiteboard-chemistry-isotope-dark.png',scale:'css'});
        await t.locator('#chemistryGlassTab').click();await t.screenshot({path:out+'/whiteboard-chemistry-panel-dark.png',scale:'css'});await t.locator('#closeChemistry').click();
        const downloadPromise=t.waitForEvent('download');await t.locator('#exportPdf').click();const download=await downloadPromise;await download.saveAs('/private/tmp/ds-chemistry-board.pdf');assert.equal(fs.readFileSync('/private/tmp/ds-chemistry-board.pdf').subarray(0,5).toString(),'%PDF-');
        await t.reload();await idle(t);await t.waitForFunction(count=>Konva.stages[0].find('Group').filter(n=>n.getAttr('boardType')==='diagram').length===count,total);
        for(const [width,height] of [[390,844],[844,390]]){
            await t.setViewportSize({width,height});await frame(t);if(!await t.locator('#toggleChemistry').isVisible())await t.locator('#moreToolsToggle').click();await t.locator('#toggleChemistry').click();
            for(const section of ['Glass','Isotopes']){
                await t.locator('#chemistry'+section+'Tab').click();if(section==='Isotopes')await t.locator('#insertIsotope:not(:disabled)').waitFor();
                const p=await t.locator('#chemistryToolbar').boundingBox();assert.ok(p.x>=0&&p.x+p.width<=width&&p.y+p.height<=height);
                assert.equal(await t.locator('#chemistryToolbar').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
                if(section==='Isotopes'&&height>600){
                    const button=await t.locator('#insertIsotope').boundingBox();assert.ok(button.y>=p.y&&button.y+button.height<=p.y+p.height);
                }
                await t.screenshot({path:`${out}/whiteboard-chemistry-${section}-${width}x${height}.png`,scale:'css'});
            }
            await t.locator('#closeChemistry').click();
        }
        await s.locator('#moreToolsToggle').click();await s.locator('#toggleChemistry').click();await s.locator('#chemistryGlassTab').click();await s.locator('[data-chemical="chem-test-tube"]').click();await idle(s);await s.waitForFunction(count=>Konva.stages[0].find('Group').filter(n=>n.getAttr('boardType')==='diagram').length===count,total+1);assert.equal(await s.locator('#chemistryToolbar').isVisible(),false);
        await s.locator('#moreToolsToggle').click();await s.locator('#toggleChemistry').click();await s.locator('#chemistryIsotopesTab').click();await s.locator('#insertIsotope:not(:disabled)').waitFor();await s.locator('#insertIsotope').click();await idle(s);
        assert.equal(await s.locator('#chemistryToolbar').isVisible(),false);assert.equal([...await saved()].filter(([,v])=>v.type==='formula').length,2);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({url:base+'/tablica.html?board='+board.id,templates:total,glassware:9,isotopes:true,chainLength:true,compactStorageBytes:data.storage_bytes,moveUndo:true,colorWidth:true,rotation:true,darkMode:true,pdf:true,reload:true,student:true,mobile:true,errors},null,2));
    }catch(error){for(const [i,context] of contexts.entries()){const page=context.pages()[0];if(page){console.error(await page.evaluate(()=>({gate:document.querySelector('#accessGate').textContent,toast:document.querySelector('#boardToast').textContent})));await page.screenshot({path:out+'/whiteboard-chemistry-debug-'+i+'.png',scale:'css'});}}throw error;}
    finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
