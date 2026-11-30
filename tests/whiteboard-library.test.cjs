const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
const M=require('../static/whiteboard-model.js');
class Element{
    constructor(tag){this.tagName=tag;this.dataset={};this.children=[];this.attributes={};this.textContent='';}
    replaceChildren(...nodes){this.children=nodes;}
    setAttribute(name,value){this.attributes[name]=value;}
}
function library(){
    const elements=Object.fromEntries(['boardLibraryStatus','boardLibraryColumns','boardLibraryList'].map(id=>[id,new Element('div')]));
    const ctx={M,URL,encodeURIComponent,Date,Intl,JSON,Map,document:{createElement:tag=>new Element(tag)},$:id=>elements[id],librarySignature:'',access:{fragment:'#access=test'}};
    vm.createContext(ctx);const date=source.match(/const boardDate=(new Intl\.DateTimeFormat\([^;]+);/)[1];vm.runInContext('const boardDate='+date+';',ctx);
    const start=source.indexOf('    function renderLibrary('),end=source.indexOf('\n    async function refreshLibrary',start);vm.runInContext(source.slice(start,end),ctx);
    return {elements,ctx,render(boards){ctx.boards=boards;vm.runInContext('renderLibrary(boards);',ctx);}};
}
test('student identity heads the library and named class titles are separate from creation dates',()=>{
    assert.match(html,/<h1 id="boardLibraryStudentName"><\/h1>/);assert.match(source,/\$\("boardLibraryStudentName"\)\.textContent=currentUser\.display_name/);
    assert.match(html,/Temat zajęć<\/span><span>Data utworzenia/);
    const app=library();app.render([{id:'one',title:'Funkcja kwadratowa',created_at:'2026-01-31T23:30:00+00:00'}]);
    const row=app.elements.boardLibraryList.children[0];assert.equal(row.children[0].textContent,'Funkcja kwadratowa');assert.equal(row.children[1].textContent,'1 lutego 2026');
    assert.equal(row.children[1].dateTime,'2026-01-31T23:30:00+00:00');assert.equal(row.href,'tablica.html?board=one#access=test');assert.equal(app.elements.boardLibraryColumns.hidden,false);
});
test('renamed class titles refresh in place as plain text and empty libraries retain the identity heading',()=>{
    const app=library(),board={id:'one',title:'Pierwsze zajęcia',created_at:'2026-11-28T10:00:00Z'};app.render([board]);const row=app.elements.boardLibraryList.children[0];
    app.render([{...board,title:'<img src=x onerror=alert(1)>'}]);assert.equal(app.elements.boardLibraryList.children[0],row);assert.equal(row.children[0].textContent,'<img src=x onerror=alert(1)>');assert.equal(row.children[0].children.length,0);
    app.render([]);assert.equal(app.elements.boardLibraryList.children.length,0);assert.equal(app.elements.boardLibraryColumns.hidden,true);assert.match(app.elements.boardLibraryStatus.textContent,/Nie masz jeszcze tablic/);
});
test('teacher board choices keep full creation dates, sizes and topics in separate readable lines',()=>{
    const ctx={M,Intl,Date};vm.createContext(ctx);
    const picker=fs.readFileSync('static/whiteboard-room-picker.js','utf8');
    const date=picker.match(/const date=(new Intl\.DateTimeFormat\([^;]+);/)[1];
    vm.runInContext('const date='+date+';',ctx);
    for(const [stamp,label] of [
        ['2026-11-29T10:00:00Z','niedziela, 29.11.2026'],
        ['2026-01-31T23:30:00Z','niedziela, 01.02.2026'],
        ['2026-07-05T22:30:00Z','poniedziałek, 06.07.2026']
    ]){
        ctx.stamp=stamp;assert.equal(vm.runInContext('date.format(new Date(stamp))',ctx),label);
    }
    assert.match(picker,/topic.textContent=room.title/);assert.match(picker,/formatBytes\(room.total_bytes/);
    assert.match(picker,/item.append\(topic,details\)/);assert.match(source,/roomPicker\?\.rooms\(rooms,boardId,ownerId\)/);
});
test('library and teacher labels update the total size next to the original creation date',()=>{
    const app=library(),board={id:'one',title:'Funkcje',created_at:'2026-11-29T08:00:00Z',storage_bytes:500,total_bytes:3500};app.render([board]);
    const row=app.elements.boardLibraryList.children[0];assert.equal(row.children[2].textContent,'3,5 kB');
    app.render([{...board,total_bytes:4500}]);assert.equal(app.elements.boardLibraryList.children[0],row);assert.equal(row.children[2].textContent,'4,5 kB');
    assert.equal(row.children[1].dateTime,board.created_at);
});
