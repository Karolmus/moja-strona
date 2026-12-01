// End-to-end materials checks, isolated localhost accounts and newly created board.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',output='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email){return fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:'local-preview-password'})}).then(r=>r.json());}
async function main(){
    const teacher=await login('board-teacher@example.test'),student=await login('board-student-mp@example.test');
    assert.ok(teacher.token&&student.token);
    const headers={Authorization:'Bearer '+teacher.token,'Content-Type':'application/json'};
    const api=async(route,body)=>{const r=await fetch(base+route,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});const result=await r.json();assert.ok(r.ok,JSON.stringify(result));return result;};
    const board=(await api('/api/boards',{title:'Kontrola lekcji, kart wzorów i kalkulatora',owner_id:student.user.id})).board,route='/api/boards/'+board.id;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'});
    const contexts=[],errors=[];
    const open=async account=>{
        const context=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:2});contexts.push(context);
        await context.addInitScript(token=>localStorage.setItem('deltaSigmaAuthToken',token),account.token);
        const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
        await page.goto(base+'/tablica.html?board='+board.id);await page.waitForFunction(id=>document.querySelector('#boardSelect').value===id,board.id);
        await page.locator('#boardApp[data-pending="false"]').waitFor();return page;
    };
    try{
        const t=await open(teacher),s=await open(student);
        await t.locator('#insertCalculator').click();await t.locator('.shared-calculator').waitFor();
        await t.locator('.calculator-input').fill('2^3+5');await t.locator('.calculator-input').press('Enter');
        await t.locator('.calculator-result').filter({hasText:'13'}).waitFor();
        await s.locator('.calculator-result').filter({hasText:'13'}).waitFor();
        await t.getByRole('button',{name:'Wybierz funkcję kalkulatora',exact:true}).click();
        await t.getByRole('button',{name:'Symbol Newtona',exact:true}).click();
        await t.locator('[data-parameter="n"]').fill('8');await t.locator('[data-parameter="k"]').fill('3');
        await t.locator('.calculator-advanced button[type="submit"]').click();
        await s.waitForFunction(()=>document.querySelector('.calculator-advanced output')?.dataset.result==='56');
        await t.locator('#boardApp[data-pending="false"]').waitFor();
        const before=(await api(route)).changes.find(c=>c.object?.type==='calculator');
        const head=await t.locator('.calculator-heading').boundingBox();
        await t.mouse.move(head.x+45,head.y+14);await t.mouse.down();await t.mouse.move(head.x+125,head.y+54,{steps:8});await t.mouse.up();
        await t.locator('#boardApp[data-pending="false"]').waitFor();
        const after=(await api(route)).changes.find(c=>c.id===before.id);
        assert.equal(after.object.x,before.object.x+80);assert.equal(after.object.y,before.object.y+40);
        await s.waitForFunction(id=>Konva.stages[0].findOne('#'+id)?.x()!==undefined,after.id);
        await t.getByRole('button',{name:'Usuń kalkulator',exact:true}).click();
        await s.locator('.shared-calculator').waitFor({state:'hidden'});await t.locator('#boardApp[data-pending="false"]').waitFor();
        const sheetSources=['wzory_matura.pdf','wzory_eo.pdf','wzory_spoza_tablic_mp.pdf'];
        await t.locator('#showSheets').click();
        for(const source of sheetSources){
            if(await t.locator('#sheetSource').inputValue()!==source)await t.locator('#sheetSource').selectOption(source);
            await t.waitForFunction(()=>document.querySelector('#sheetMessage').textContent===''&&document.querySelector('#sheetCanvas').width>100);
            const pixels=await t.evaluate(()=>{
                const canvas=document.querySelector('#sheetCanvas'),data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
                let ink=0;for(let i=0;i<data.length;i+=4)if(data[i]<150&&data[i+1]<150&&data[i+2]<150&&data[i+3]>0)ink++;return ink;
            });assert.ok(pixels>100,source+' must contain rendered text.');
        }
        await t.evaluate(()=>{
            const select=document.querySelector('#sheetSource');
            for(const value of ['wzory_eo.pdf','wzory_matura.pdf','wzory_spoza_tablic_mp.pdf']){
                select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));
            }
        });
        await t.waitForFunction(()=>document.querySelector('#sheetMessage').textContent===''&&document.querySelector('#sheetCanvas').width>100);
        await t.locator('#sheetCrop').click();const sheet=await t.locator('#sheetCanvas').boundingBox();
        await t.mouse.move(sheet.x+30,sheet.y+30);await t.mouse.down();await t.mouse.move(sheet.x+300,sheet.y+200,{steps:12});await t.mouse.up();
        await t.locator('#cutFormula:not([disabled])').click();await t.locator('#sheetDialog').waitFor({state:'hidden'});
        await t.locator('#boardApp[data-pending="false"]').waitFor();
        let saved=(await api(route)).changes.filter(c=>!c.deleted);const crop=saved.find(c=>c.object.type==='image');assert.ok(crop);
        await s.locator('#boardImages img').waitFor();
        const sourceBytes=fs.readFileSync(path.resolve('zadania/kurs/mp/lekcja_8/3.png'));
        await t.evaluate(encoded=>{
            const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),transfer=new DataTransfer();
            transfer.items.add(new File([bytes],'zadanie.png',{type:'image/png'}));
            document.querySelector('#boardCanvas').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
        },sourceBytes.toString('base64'));
        await t.waitForFunction(()=>document.querySelectorAll('#boardImages img').length===2&&document.querySelector('#boardApp').dataset.pending==='false');
        saved=(await api(route)).changes.filter(c=>!c.deleted);
        const pasted=saved.find(c=>c.object.type==='image'&&c.id!==crop.id);assert.ok(pasted);
        const downloaded=Buffer.from(await (await fetch(base+route+'/images/'+pasted.object.imageId,{headers})).arrayBuffer());
        assert.deepEqual(downloaded,sourceBytes,'Dragging a task must not reduce its original image quality.');
        await t.locator('#showLessons').click();await t.locator('#loadLesson:not([disabled])').waitFor();
        await t.locator('#lessonCourse').selectOption('mp');await t.locator('#lessonNumber').selectOption('9');await t.locator('#lessonSection').selectOption('zadania');
        const importResponse=t.waitForResponse(r=>r.url()===base+route+'/lessons'&&r.request().method()==='POST');
        await t.locator('#loadLesson').click();const imported=await (await importResponse).json();assert.ok(imported.count>=20);
        await t.locator('#lessonMessage').filter({hasText:'Wstawiono:'}).waitFor();await t.locator('#boardApp[data-pending="false"]').waitFor();
        const taskHeaders=imported.changes.filter(c=>c.object?.type==='header');
        const lessonTasks=JSON.parse(fs.readFileSync(path.resolve('zadania/kurs/mp/lekcja_9/lekcja_9_funkcja_kwadratowa.json'),'utf8'))
            .filter(t=>(t.coursePart||t.section||'zadania')==='zadania');
        assert.equal(taskHeaders.length,lessonTasks.length);
        assert.equal(imported.changes.filter(c=>c.object?.type==='image').length,imported.count);
        assert.ok(taskHeaders.every(c=>c.object.title.startsWith('Lekcja 9')));
        await t.waitForFunction(()=>[...document.querySelectorAll('#boardImages img')].every(img=>img.complete&&img.naturalWidth));
        const stateBeforeDuplicate=(await api(route)).changes.length;
        await t.locator('#loadLesson').click();await t.locator('#lessonMessage').filter({hasText:'Te zadania są już na tablicy.'}).waitFor();
        assert.equal((await api(route)).changes.length,stateBeforeDuplicate,'Repeated lesson selection must not duplicate tasks.');
        await t.locator('#closeLessons').click();await t.mouse.move(10,10);
        await t.screenshot({path:path.join(output,'whiteboard-predeploy-materials-20261128.png')});
        await t.reload();await t.waitForFunction(()=>document.querySelectorAll('#boardImages img').length>20);
        assert.equal(await t.locator('#saveStatus').count(),0);
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({preview:base+'/tablica.html?board='+board.id,sharedArithmetic:true,sharedAdvancedCalculator:true,
            draggableCalculator:true,formulaSheets:sheetSources.length,rapidSheetSwitching:true,sheetCropShared:true,droppedImageBytesUnchanged:true,
            importedTasks:taskHeaders.length,importedImages:imported.count,vectorHeaders:taskHeaders.length,duplicateImportPrevented:true,reloaded:true,errors}));
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
