// Disposable localhost accounts and board only. No production data is read or changed.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),path=require('node:path');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function login(email,password){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});assert.equal(r.status,200);return r.json();}
async function api(session,route,body){const r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;}
async function main(){
    const admin=await login('board-preview@example.test','local-preview-password'),suffix=crypto.randomBytes(4).toString('hex');
    const tutor=await api(admin,'/api/admin/teachers',{display_name:'Anna Nowak',email:'calc-keyboard-'+suffix}),teacher=await login(tutor.teacher.email,tutor.temporary_password);
    const pupil=await api(teacher,'/api/admin/students',{display_name:'Alicja Nowak',email:'calc-pupil-'+suffix}),student=await login(pupil.student.email,pupil.temporary_password);
    const board=(await api(teacher,'/api/boards',{owner_id:pupil.student.id,title:'Klawiatura kalkulatora'})).board;
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),contexts=[],errors=[];
    async function open(session){const context=await browser.newContext({viewport:{width:1366,height:900},deviceScaleFactor:1});contexts.push(context);await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');},{token:session.token,email:session.user.email});const page=await context.newPage();page.setDefaultTimeout(25000);page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();return page;}
    const idle=page=>page.locator('#boardApp[data-pending="false"]').waitFor();
    // Playwright maps unshifted numpad digits to NumLock-off navigation keys.
    const keypad=(page,key)=>page.keyboard.press(/^Numpad(?:[0-9]|Decimal)$/.test(key)?'Shift+'+key:key);
    const result=(calculator,text)=>calculator.locator('.calculator-result').filter({hasText:new RegExp('^'+text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')}).waitFor();
    try{
        const t=await open(teacher),s=await open(student);await s.locator('#boardCanvas').focus();
        await t.locator('#insertCalculator').click();const calc=t.locator('.shared-calculator').first(),peer=s.locator('.shared-calculator').first();await calc.waitFor();await peer.waitFor();await idle(t);
        assert.match(await calc.locator('.calculator-input').evaluate(e=>getComputedStyle(e).fontFamily),/Courier New/);
        assert.match(await calc.locator('.calculator-result').evaluate(e=>getComputedStyle(e).fontFamily),/Courier New/);
        assert.doesNotMatch(await calc.locator('.number-key').first().evaluate(e=>getComputedStyle(e).fontFamily),/Courier|monospace/);
        assert.equal(await calc.locator('.calculator-keys button').count(),21);assert.equal(await calc.locator('.calculator-keys img').count(),9);
        await calc.locator('.calculator-keys img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
        assert.equal(await calc.locator('[data-calculator-key="C"]').textContent(),'AC');
        assert.equal(await calc.evaluate(el=>document.activeElement===el),true);assert.equal(await s.locator('#boardCanvas').evaluate(el=>document.activeElement===el),true);
        for(const key of ['Numpad1','Numpad2','NumpadAdd','Numpad3','NumpadEnter'])await keypad(t,key);await result(calc,'15');await idle(t);await result(peer,'15');
        await t.keyboard.type('12.5/2=');await result(calc,'6,25');
        await t.keyboard.press('Escape');for(const key of ['Numpad1','NumpadDecimal','Numpad5','NumpadAdd','Numpad2','NumpadEnter'])await keypad(t,key);await result(calc,'3,5');
        await t.keyboard.press('Delete');await t.keyboard.type('48/6-2*3');await t.keyboard.press('Enter');await result(calc,'2');
        await t.keyboard.press('Escape');await t.keyboard.type('200+10%');await result(calc,'220');
        await t.keyboard.press('Escape');await calc.locator('.calculator-keys button').filter({hasText:/^7$/}).click();await keypad(t,'NumpadAdd');await keypad(t,'Numpad2');await t.keyboard.press('Enter');await result(calc,'9');
        await keypad(t,'NumpadMultiply');await keypad(t,'Numpad3');await t.keyboard.press('Enter');await result(calc,'27');await keypad(t,'Numpad4');assert.equal(await calc.locator('.calculator-input').inputValue(),'4');
        const input=calc.locator('.calculator-input');await input.fill('12345');await input.evaluate(el=>el.setSelectionRange(2,2));await input.press('Backspace');assert.equal(await input.inputValue(),'1345');
        await input.evaluate(el=>el.setSelectionRange(1,3));await input.press('9');assert.equal(await input.inputValue(),'195');await input.press('=');await result(calc,'195');
        await calc.focus();await t.keyboard.press('Control+A');assert.deepEqual(await input.evaluate(el=>({focused:document.activeElement===el,start:el.selectionStart,end:el.selectionEnd})),{focused:true,start:0,end:3});
        await input.press('8');await input.press('Enter');await result(calc,'8');
        await calc.focus();const tool=await t.locator('[data-tool][aria-pressed="true"]').first().getAttribute('data-tool');for(const key of ['w','z','d','b','p'])await t.keyboard.press(key);assert.equal(await t.locator('[data-tool][aria-pressed="true"]').first().getAttribute('data-tool'),tool);
        await idle(t);await peer.focus();await s.keyboard.press('Escape');await s.keyboard.type('3,5*2');await s.keyboard.press('NumpadEnter');await result(peer,'7');await idle(s);await result(calc,'7');
        await calc.locator('[aria-label="Wybierz funkcję kalkulatora"]').click();await calc.locator('.calculator-menu button').filter({hasText:/^Symbol Newtona$/}).click();
        assert.equal(await calc.locator('[data-parameter="n"]').evaluate(el=>document.activeElement===el),true);
        await t.keyboard.type('5');await t.keyboard.press('Tab');await t.keyboard.type('2');await t.keyboard.press('NumpadEnter');await calc.locator('.calculator-advanced output[data-result="10"]').waitFor();await idle(t);
        await calc.locator('[aria-label="Wybierz funkcję kalkulatora"]').click();await calc.locator('.calculator-menu button').filter({hasText:/^Podstawowy$/}).click();assert.equal(await calc.evaluate(el=>document.activeElement===el),true);
        await t.keyboard.type('2+3');await t.keyboard.press('Enter');await result(calc,'5');await idle(t);
        await t.locator('#insertCalculator').click();const second=t.locator('.shared-calculator').nth(1);await second.waitFor();await idle(t);await t.keyboard.type('9-1=');await result(second,'8');assert.equal(await calc.locator('.calculator-result').textContent(),'5');
        await calc.focus();await t.keyboard.type('6=');await result(calc,'6');assert.equal(await second.locator('.calculator-result').textContent(),'8');
        await t.locator('#boardCanvas').focus();await t.keyboard.press('z');assert.equal(await t.locator('[data-tool="line"]').getAttribute('aria-pressed'),'true');
        await calc.focus();await t.screenshot({path:path.join(out,'whiteboard-calculator-keyboard.png'),scale:'css'});
        await calc.screenshot({path:path.join(out,'whiteboard-calculator-buttons-light.png'),scale:'css'});
        await t.locator('#toggleTheme').click();await calc.screenshot({path:path.join(out,'whiteboard-calculator-buttons-dark.png'),scale:'css'});await t.locator('#toggleTheme').click();
        await idle(t);await t.reload();await idle(t);
        const stored=t.locator('.shared-calculator');await stored.first().waitFor();assert.deepEqual((await stored.locator('.calculator-result').allTextContents()).sort(),['6','8']);
        assert.deepEqual(errors,[]);console.log(JSON.stringify({autoFocusForLocalCalculatorOnly:true,numpad:true,numberRow:true,decimalCommaAndPoint:true,enterAndEquals:true,percent:true,pointerThenKeyboard:true,caretAndSelection:true,selectAll:true,boardShortcutsIsolated:true,studentKeyboardAndSharing:true,advancedNumpadEnter:true,multipleCalculatorsIndependent:true,reloadPreservesResults:true,errors},null,2));
    }catch(error){const page=contexts[0]?.pages()[0];if(page){console.error(await page.evaluate(()=>({active:document.activeElement?.outerHTML.slice(0,200),calcs:[...document.querySelectorAll('.shared-calculator')].map(el=>({expression:el.querySelector('.calculator-input').value,result:el.querySelector('.calculator-result').textContent}))})));await page.screenshot({path:path.join(out,'whiteboard-calculator-keyboard-debug.png'),scale:'css'});}throw error;
    }finally{for(const context of contexts)await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
