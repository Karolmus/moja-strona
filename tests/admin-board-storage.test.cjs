const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/admin-board-storage.js','utf8'),html=fs.readFileSync('admin.html','utf8');
class Element{
    constructor(tag='div'){this.tagName=tag;this.textContent='';this.children=[];this.dataset={};this.attributes={};this.listeners={};this.disabled=false;}
    append(...nodes){this.children.push(...nodes);}
    appendChild(node){this.append(node);}
    replaceChildren(...nodes){this.children=nodes;}
    setAttribute(key,value){this.attributes[key]=value;}
    addEventListener(type,fn){this.listeners[type]=fn;}
    async click(){if(!this.disabled)await this.listeners.click?.();}
}
function setup(fetcher,confirm=false){
    const elements=Object.fromEntries(['boardStorageRows','boardStorageStatus','boardStoragePrev','boardStorageNext','refreshBoardStorage','boardStorageCount','boardStorageDrawings','boardStorageImages','boardStorageTotal','boardStoragePage','boardStorageSummary','boardStorageSummaryActive','boardStorageSummaryRetained','boardStorageSummaryStored','boardStorageRetained'].map(id=>[id,new Element()]));
    const calls=[],window={addEventListener(){},confirm:()=>confirm,apiFetch:async(route,options)=>{calls.push(route);return fetcher(route,options);}};
    vm.runInNewContext(source,{window,Intl,Date,Number,document:{hidden:false,addEventListener(){},getElementById:id=>elements[id],createElement:tag=>new Element(tag),querySelector:()=>({click(){}})}});
    return {elements,calls,api:window.DSBoardStorage,panel:window.DSBoardStorage.create()};
}
const empty=()=>({overview:{board_count:0,drawing_bytes:0,image_bytes:0,total_bytes:0},boards:[],page:1,page_count:1});
test('storage sizes use decimal units and reports are lazy and restricted to the administrator tab',async()=>{
    const app=setup(empty);assert.equal(app.calls.length,0);
    for(const [bytes,label] of [[0,'0 B'],[123,'123 B'],[1500,'1,5 kB'],[5000000,'5 MB'],[1200000000,'1,2 GB'],[-1,'-'],[NaN,'-']])assert.equal(app.api.formatBytes(bytes),label);
    assert.match(html,/data-admin-tab="boards" data-admin-only>Tablice/);
    assert.match(html,/if\(!isPanelAdmin && tab !== "students"\) return/);
    assert.match(html,/if\(isPanelAdmin\) boardStoragePanel = window.DSBoardStorage.create\(\)/);
    assert.match(html,/if\(tab === "boards"\) void boardStoragePanel\?\.load\(\)/);
    await app.panel.load();assert.equal(app.elements.boardStorageCount.textContent,'0');assert.equal(app.elements.boardStorageTotal.textContent,'0 B');
    assert.equal(app.elements.boardStorageRows.children[0].children[0].textContent,'Brak tablic.');
    assert.equal(app.elements.boardStoragePrev.disabled,true);assert.equal(app.elements.boardStorageNext.disabled,true);
});
test('board removal is confirmed and refreshes totals only after a successful DELETE',async()=>{
    const data={...empty(),overview:{board_count:1,drawing_bytes:100,image_bytes:0,total_bytes:100},boards:[{id:'sample-board',title:'Lekcja',student_name:'Uczeń',created_at:'2026-11-29T10:00:00Z',drawing_bytes:100,image_bytes:0,total_bytes:100}]};
    for(const approved of [false,true]){
        let removed=false;
        const app=setup((_path,options)=>{if(options?.method==='DELETE'){removed=true;return {deleted:true};}return removed?empty():data;},approved);
        await app.panel.load();const remove=app.elements.boardStorageRows.children[0].children[1].children[1].children[2];
        await remove.click();assert.equal(removed,approved);assert.equal(app.elements.boardStorageCount.textContent,approved?'0':'1');
    }
});
test('report trusts deduplicated totals and renders topics and student names as text',async()=>{
    const data={...empty(),overview:{board_count:2,drawing_bytes:1200,image_bytes:3000,total_bytes:4200},boards:[{
        title:'<img src=x onerror=alert(1)>',student_name:'<b>Uczeń</b>',created_at:'2026-01-31T23:30:00Z',drawing_bytes:600,image_bytes:3000,total_bytes:3600
    }]};
    const app=setup(()=>data);await app.panel.load();
    assert.equal(app.elements.boardStorageTotal.textContent,'4,2 kB');
    const cells=app.elements.boardStorageRows.children[0].children;
    assert.equal(cells[0].textContent,'<b>Uczeń</b>');assert.equal(cells[0].children.length,0);
    assert.equal(cells[1].children[0].textContent,'<img src=x onerror=alert(1)>');assert.equal(cells[1].children[0].children.length,0);
    assert.equal(cells[1].children[0].tagName,'a');assert.match(cells[1].children[0].href,/^tablica.html\?board=/);
    assert.equal(cells[1].children[1].children[0].textContent,'niedziela, 01.02.2026');assert.equal(cells[4].textContent,'3,6 kB');
    assert.equal(app.calls[0],'/api/admin/boards/storage?page=1');
});
test('pagination and refresh fetch only the selected metadata page and recover from errors',async()=>{
    let failure=false;
    const app=setup(route=>{if(failure)throw new Error('Brak połączenia');return {...empty(),page:Number(new URL(route,'http://localhost').searchParams.get('page')),page_count:2};});
    await app.panel.load();assert.equal(app.elements.boardStorageNext.disabled,false);
    await app.elements.boardStorageNext.click();assert.equal(app.elements.boardStoragePage.textContent,'2 / 2');assert.equal(app.elements.boardStorageNext.disabled,true);
    await app.elements.boardStoragePrev.click();assert.equal(app.elements.boardStoragePage.textContent,'1 / 2');
    failure=true;await app.elements.refreshBoardStorage.click();assert.equal(app.elements.boardStorageStatus.textContent,'Brak połączenia');assert.equal(app.elements.refreshBoardStorage.disabled,false);
    failure=false;await app.elements.refreshBoardStorage.click();assert.equal(app.elements.boardStorageStatus.textContent,'');assert.equal(app.elements.boardStorageRows.attributes['aria-busy'],'false');
});
test('requests cannot overlap and topic naming is consistent in the board UI',async()=>{
    let release;const app=setup(()=>new Promise(resolve=>{release=resolve;}));
    const first=app.panel.load();assert.equal(app.elements.refreshBoardStorage.disabled,true);await app.panel.load();assert.equal(app.calls.length,1);
    release(empty());await first;assert.equal(app.elements.refreshBoardStorage.disabled,false);
    const board=fs.readFileSync('tablica.html','utf8');assert.doesNotMatch(board,/Tytuł zajęć/);assert.match(board,/<label for="boardTitle">Temat zajęć/);
    const css=fs.readFileSync('static/admin-board-storage.css','utf8');
    assert.match(css,/\.board-storage-table\s*\{[^}]*min-width:0/);
    assert.match(css,/@media\(max-width:650px\)/);assert.match(css,/grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});
test('the top summary fetches totals without downloading board rows and distinguishes retained originals',async()=>{
    const app=setup(()=>({overview:{board_count:1,drawing_bytes:1000,image_bytes:2000,total_bytes:3000,stored_total_bytes:8000,retained_image_bytes:5000}}));
    await app.panel.loadSummary();assert.deepEqual(app.calls,['/api/admin/boards/storage?summary=1']);
    assert.equal(app.elements.boardStorageSummaryActive.textContent,'3 kB');assert.equal(app.elements.boardStorageSummaryRetained.textContent,'5 kB');
    assert.equal(app.elements.boardStorageSummaryStored.textContent,'8 kB');assert.equal(app.elements.boardStorageSummary.hidden,false);
    assert.ok(html.indexOf('id="boardStorageSummary"')<html.indexOf('<div class="admin-toolbar">'));
    assert.match(html,/if\(isPanelAdmin&&!boardStudentPreviewId\)void boardStoragePanel\?\.loadSummary\?\.\(\)/);
});
test('a late summary response cannot overwrite a more recent full storage report',async()=>{
    let release;
    const app=setup(route=>route.includes('summary=1')?new Promise(resolve=>{release=resolve;}):{...empty(),overview:{board_count:1,drawing_bytes:2000,image_bytes:1000,total_bytes:3000}});
    const pending=app.panel.loadSummary();await app.panel.load();assert.equal(app.elements.boardStorageSummaryActive.textContent,'3 kB');
    release({overview:{board_count:1,drawing_bytes:1000,image_bytes:0,total_bytes:1000}});await pending;
    assert.equal(app.elements.boardStorageSummaryActive.textContent,'3 kB');
});
