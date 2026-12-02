// Isolated localhost preview only; existing sample users and a disposable board.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('/Users/karolmusiol/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='http://127.0.0.1:8799',out='/Users/karolmusiol/.codex/visualizations/2026/06/17/019ed65b-3fac-7f30-8716-ce10ae8cf6bf';
async function main(){
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'board-teacher@example.test',password:'local-preview-password'})}).then(r=>r.json());assert.ok(login.token);
    const {board}=JSON.parse(fs.readFileSync('/private/tmp/ds-whiteboard-responsive-layout.json','utf8'));
    const browser=await chromium.launch({headless:true,executablePath:'/Users/karolmusiol/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'}),errors=[],reports=[];
    try{
        for(const [width,height] of [[1440,1000],[390,844],[844,390]]){
            const context=await browser.newContext({viewport:{width,height},hasTouch:width<1000});
            await context.addInitScript(({token,email})=>{localStorage.setItem('deltaSigmaAuthToken',token);localStorage.setItem('deltaSigmaPrivacyPolicyAccepted:'+email,'yes');localStorage.setItem('dsBoardGeometryOpen','false');},{token:login.token,email:login.user.email});
            const page=await context.newPage();page.setDefaultTimeout(45000);page.on('pageerror',error=>errors.push(error.message));
            await page.goto(base+'/tablica.html?board='+board.id);await page.locator('#boardApp[data-pending="false"]').waitFor();
            assert.equal(await page.locator('#toggleExtras').count(),0);assert.equal(await page.locator('#showHomework .tool-badge').textContent(),'PD');
            if(!await page.locator('#showSheets').isVisible())await page.locator('#moreToolsToggle').click();
            for(const id of ['showSheets','insertCalculator','showLessons','insertPhonePhoto','insertDocument'])assert.equal(await page.locator('#'+id).isVisible(),true);
            await page.locator('#showSheets').click();await page.locator('#sheetPage[data-ready="true"]').waitFor();
            await page.evaluate(()=>{const search=window.DSWhiteboardSheetSearch,original=search.index;window.qaSearchPages=0;search.index=function(...args){window.qaSearchPages++;return original(...args);};});
            async function find(query){
                await page.locator('#sheetSearch').fill(query);await page.waitForFunction(()=>/^\d+ \/ \d+$|Brak wyników|Błąd wyszukiwania/.test(document.querySelector('#sheetSearchResult').textContent));
                assert.match(await page.locator('#sheetSearchResult').textContent(),/^\d+ \/ \d+$/,query);
                await page.locator('.sheet-search-highlight').first().waitFor();
                const match=await page.locator('.sheet-search-highlight').first().boundingBox(),viewport=await page.locator('#sheetViewport').boundingBox();
                assert.ok(match.y>=viewport.y-1&&match.y<viewport.y+viewport.height,JSON.stringify({match,viewport}));
                return await page.locator('#sheetSearchResult').textContent();
            }
            const math=await find('funkcja kwadratowa');assert.ok(Number(math.split('/')[1])>=2);
            await page.locator('#sheetSearchNext').click();assert.match(await page.locator('#sheetSearchResult').textContent(),/^2 \/ /);
            await page.locator('#sheetSearchPrevious').click();assert.match(await page.locator('#sheetSearchResult').textContent(),/^1 \/ /);
            await page.screenshot({path:`${out}/whiteboard-sheet-search-${width}x${height}.png`,scale:'css'});
            const indexed=await page.evaluate(()=>window.qaSearchPages);await page.locator('#sheetSearch').fill('qwerty-nie-ma-takiego-zagadnienia');await page.waitForFunction(()=>document.querySelector('#sheetSearchResult').textContent==='Brak wyników');assert.equal(await page.locator('#sheetSearchNext').isDisabled(),true);assert.equal(await page.evaluate(()=>window.qaSearchPages),indexed);
            await page.locator('#sheetSearchClear').click();assert.equal(await page.locator('.sheet-search-highlight').count(),0);
            await page.locator('#sheetSearch').fill('loga');await page.locator('[data-sheet-source="wzory_eo.pdf"]').click();const eo=await find('predkosc');
            await page.locator('[data-sheet-source="wzory_spoza_tablic_mp.pdf"]').click();const extra=await find('logarytmy');
            await page.locator('[data-sheet-source="wzory_fizykochemiczne_EM2023.pdf"]').click();const physics=await find('kinematyka');
            await page.locator('#sheetSearch').press('Escape');assert.equal(await page.locator('#sheetDialog').isVisible(),true);assert.equal(await page.locator('#sheetSearch').inputValue(),'');
            await page.locator('[data-close="sheetDialog"]').click();
            if(!await page.locator('#showSheets').isVisible())await page.locator('#moreToolsToggle').click();await page.locator('#showSheets').click();await page.locator('#sheetPage[data-ready="true"]').waitFor();await find('dynamika');
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
            reports.push({viewport:`${width}x${height}`,math,eo,extra,physics,previousNext:true,clear:true,sourceRace:true,reopen:true});await context.close();
        }
        assert.deepEqual(errors,[]);console.log(JSON.stringify({reports,errors},null,2));
    }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
