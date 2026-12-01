const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const C=require('../static/whiteboard-calendar.js'),M=require('../static/whiteboard-model.js');
const source=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
class Element{
    constructor(tag){this.tagName=tag;this.dataset={};this.children=[];this.attributes={};this.textContent='';this.listeners={};}
    replaceChildren(...nodes){this.children=nodes;}
    append(...nodes){this.children.push(...nodes);}
    setAttribute(name,value){this.attributes[name]=value;}
    removeAttribute(name){delete this.attributes[name];}
    addEventListener(name,fn){this.listeners[name]=fn;}
    focus(){this.focused=true;}
}
function calendar(showDetails=true,options={}){
    const elements=Object.fromEntries(['boardLibraryList','boardCalendarTitle','boardCalendarCount','boardCalendarEmpty','boardCalendarPrevious','boardCalendarNext','boardCalendarToday'].map(id=>[id,new Element('div')]));
    const context={window:{},Intl,Date,Map,Set,JSON,encodeURIComponent,document:{createElement:tag=>new Element(tag),getElementById:id=>elements[id]}};
    vm.createContext(context);vm.runInContext(fs.readFileSync('static/whiteboard-calendar.js','utf8'),context);
    const view=context.window.DSWhiteboardCalendar.bind({fragment:'#access=test',formatBytes:M.formatBytes,showDetails,now:()=>new Date('2026-11-30T12:00:00Z'),...options});
    const descendants=node=>[node,...node.children.flatMap(descendants)];
    const all=()=>descendants(elements.boardLibraryList),rows=()=>all().filter(node=>node.dataset.board);
    return {elements,view,rows,day:key=>all().find(day=>day.dataset.date===key),week:key=>all().find(week=>week.dataset.week===key)};
}
test('calendar groups creation dates in Warsaw, including midnight and daylight saving boundaries',()=>{
    assert.equal(C.dayKey('2026-01-31T23:30:00Z'),'2026-02-01');
    assert.equal(C.dayKey('2026-07-05T22:30:00Z'),'2026-07-06');
    assert.equal(C.dayKey('invalid'),'');assert.equal(C.shiftMonth('2026-01',-1),'2025-12');assert.equal(C.shiftMonth('2026-12',1),'2027-01');
    assert.throws(()=>C.monthCells('2026-13'));
});
test('month grid begins on Monday, handles leap years and contains complete weeks',()=>{
    const november=C.monthCells('2026-11');assert.equal(november.length,42);assert.equal(november[0].key,'2026-10-26');assert.equal(november.at(-1).key,'2026-12-06');
    assert.equal(november[6].weekday,'niedziela');assert.equal(november[6].outside,false);assert.equal(november[6].weekend,true);
    assert.equal(C.monthCells('2021-02').length,28);assert.ok(C.monthCells('2024-02').some(day=>day.key==='2024-02-29'));
});
test('teacher opens the current week fully and archived weeks as compact previews, retaining manual expansion on refresh',()=>{
    assert.equal(C.weekKey('2026-11-30'),'2026-11-30');assert.equal(C.weekKey('2027-01-01'),'2026-12-28');
    const app=calendar(),old={id:'old',title:'Funkcje',created_at:'2026-11-05T09:00:00Z'},current={id:'current',title:'Powtórka',created_at:'2026-11-30T09:00:00Z'};
    app.view.render([old,current],12);assert.equal(app.week('2026-11-30').dataset.expanded,'true');assert.equal(app.week('2026-11-02').dataset.expanded,'false');
    assert.equal(app.elements.boardLibraryList.children[0].dataset.week,'2026-11-30');
    app.week('2026-11-02').children[0].listeners.click();assert.equal(app.week('2026-11-02').dataset.expanded,'true');
    app.view.render([{...old,total_bytes:8000},current],12);assert.equal(app.week('2026-11-02').dataset.expanded,'true');
    app.view.render([old,current],13);assert.equal(app.week('2026-11-02').dataset.expanded,'false');
    app.day('2026-11-05').children[2].listeners.click();assert.equal(app.week('2026-11-02').dataset.expanded,'true');assert.equal(app.rows().find(row=>row.dataset.board==='old').focused,true);
});
test('a full teacher week includes boards across month boundaries, without changing the student month grid',()=>{
    const current={id:'one',title:'Poniedziałek',created_at:'2026-11-30T09:00:00Z'},next={id:'two',title:'Środa',created_at:'2026-12-02T09:00:00Z'};
    for(const staff of [true,false]){
        const app=calendar(staff);app.view.render([current],12);app.view.render([current,next],12);
        assert.equal(app.elements.boardCalendarTitle.textContent,'Listopad 2026');assert.equal(app.rows().length,staff?2:1);
        assert.equal(app.elements.boardLibraryList.dataset.weekly,String(staff));
    }
});
test('multiple boards on one date remain separate and ordered newest first without mutating input',()=>{
    const boards=[{id:'a',created_at:'2026-01-31T23:30:00Z'},{id:'b',created_at:'2026-02-01T09:00:00Z'},{id:'c',created_at:'2026-01-31T21:00:00Z'},{id:'d',created_at:'invalid'}];
    assert.deepEqual(C.monthBoards(boards,'2026-02').map(board=>board.id),['b','a']);assert.deepEqual(boards.map(board=>board.id),['a','b','c','d']);
});
test('calendar links retain the student access fragment and show titles, times and sizes safely',()=>{
    const app=calendar(),board={id:'one',title:'Funkcja kwadratowa',created_at:'2026-11-30T09:00:00Z',total_bytes:3500};app.view.render([board],12);
    const row=app.rows()[0];assert.equal(row.children[0].textContent,board.title);assert.equal(row.href,'tablica.html?board=one#access=test');
    assert.equal(row.children[1].children[0].textContent,'10:00');assert.equal(row.children[1].children[0].dateTime,board.created_at);assert.equal(row.children[1].children[1].textContent,'3,5 kB');
    assert.match(row.attributes['aria-label'],/poniedziałek, 30 listopada 2026/);assert.equal(app.day('2026-11-30').dataset.today,'true');
    const day=app.day('2026-11-30');app.view.render([board],12);assert.equal(app.day('2026-11-30'),day);assert.equal(app.rows()[0],row);
    app.view.render([{...board,title:'<img src=x onerror=alert(1)>',total_bytes:4500}],12);
    assert.equal(app.rows()[0],row);assert.equal(row.children[0].textContent,'<img src=x onerror=alert(1)>');assert.equal(row.children[0].children.length,0);assert.equal(row.children[1].children[1].textContent,'4,5 kB');
});
test('month navigation survives automatic refresh and resets when another student is selected',()=>{
    const app=calendar(),board={id:'one',title:'Funkcje',created_at:'2026-11-30T09:00:00Z'};app.view.render([board],12);
    app.elements.boardCalendarPrevious.listeners.click();assert.equal(app.elements.boardCalendarTitle.textContent,'Październik 2026');assert.equal(app.rows().length,0);
    app.view.render([board],12);assert.equal(app.elements.boardCalendarTitle.textContent,'Październik 2026');
    app.elements.boardCalendarToday.listeners.click();assert.equal(app.elements.boardCalendarTitle.textContent,'Listopad 2026');assert.equal(app.rows().length,1);
    app.view.render([{...board,id:'two',created_at:'2026-09-15T09:00:00Z'}],13);assert.equal(app.elements.boardCalendarTitle.textContent,'Wrzesień 2026');assert.equal(app.rows()[0].dataset.board,'two');
    app.view.render([],14);assert.equal(app.elements.boardCalendarTitle.textContent,'Listopad 2026');assert.equal(app.elements.boardCalendarEmpty.hidden,false);assert.equal(app.rows().length,0);
});
test('student calendar entries contain only the topic, without time or file size, including accessible labels',()=>{
    const app=calendar(false),board={id:'one',title:'Funkcja liniowa',created_at:'2026-11-30T09:00:00Z',total_bytes:3500};app.view.render([board],12);
    const row=app.rows()[0];assert.equal(row.children.length,1);assert.equal(row.children[0].textContent,board.title);
    assert.doesNotMatch(row.attributes['aria-label'],/10:00|kB/);assert.equal(row.href,'tablica.html?board=one#access=test');
    app.view.render([{...board,total_bytes:8500}],12);assert.equal(app.rows()[0],row);assert.equal(row.children.length,1);
    assert.match(source,/showDetails:isTeacher/);
});
test('teacher calendar is aggregated by month and opening a board still selects its owner for in-board navigation',()=>{
    assert.match(source,/if\(!requested\)await showLibrary\(\)/);assert.match(source,/if\(inLibrary\)await showLibrary\(\);else await loadBoard/);
    assert.match(source,/\/api\/boards\/calendar\?month=\$\{encodeURIComponent\(month\)\}/);assert.match(source,/epoch!==libraryEpoch/);
    assert.match(source,/calendar.render\(boards,isTeacher\?'staff-calendar':ownerId\)/);
    assert.match(source,/ownerId=board.owner_id;await refreshRooms\(\);await loadBoard\(key\)/);
    assert.match(html,/<h1 id="boardLibraryStudentName"><\/h1>/);assert.match(html,/id="boardCalendarPrevious"/);assert.doesNotMatch(html,/id="newLibraryBoard"/);
    assert.match(source,/setInterval\(refreshLibrary,1000\)/);assert.match(source,/\$\("boardLibraryButton"\)\.hidden=false/);
    const picker=fs.readFileSync('static/whiteboard-room-picker.js','utf8');assert.match(picker,/topic.textContent=room.title/);assert.match(picker,/item.append\(topic,details\)/);
});
test('aggregated calendar names the student on staff entries only, and month navigation requests fresh data',()=>{
    const requested=[],app=calendar(true,{initialMonth:'2026-11',onMonthChange:month=>requested.push(month)});
    const board={id:'one',title:'Funkcje',student_name:'Aleksandra Kowalska',created_at:'2026-11-30T09:00:00Z'};
    app.view.render([board],'staff-calendar');const row=app.rows()[0];assert.equal(row.children[2].textContent,board.student_name);assert.match(row.attributes['aria-label'],/Aleksandra Kowalska/);
    app.view.render([{...board,student_name:'Nowe nazwisko'}],'staff-calendar');assert.equal(row.children[2].textContent,'Nowe nazwisko');
    app.elements.boardCalendarPrevious.listeners.click();assert.equal(app.view.month(),'2026-10');assert.deepEqual(requested,['2026-10']);
    app.elements.boardCalendarToday.listeners.click();assert.equal(app.view.month(),'2026-11');assert.deepEqual(requested,['2026-10','2026-11']);
    const student=calendar(false);student.view.render([board],12);assert.equal(student.rows()[0].children.length,1);assert.doesNotMatch(student.rows()[0].attributes['aria-label'],/Kowalska/);
});
test('today is subtly marked without green backgrounds and remains visible on mobile without boards',()=>{
    const css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.match(css,/\.board-calendar-day\[data-today="true"\] \{ background:#f0f4f8; box-shadow:inset 0 0 0 1px #b1c2d3/);
    assert.doesNotMatch(css,/\.board-tab\[data-today="true"\][^{]*\{[^}]*#(?:16865c|e4f2e9|e2f3e9)/);
    assert.match(css,/\.board-calendar-date::before \{ content:'Dzisiaj'/);
    assert.match(css,/\[data-empty="true"\]:not\(\[data-today="true"\]\)/);
});
test('homework is shown safely below the topic and refreshes without rebuilding the student calendar',()=>{
    for(const staff of [false,true]){
        const app=calendar(staff),board={id:'one',title:'Funkcja kwadratowa',created_at:'2026-11-30T09:00:00Z'};
        app.view.render([board],12);const row=app.rows()[0],day=app.day('2026-11-30');
        app.view.render([{...board,homework:'Zadania 1-3.\n<img src=x onerror=alert(1)>'}],12);
        assert.equal(app.rows()[0],row);assert.equal(app.day('2026-11-30'),day);
        const homework=row.children[staff?3:1];assert.equal(homework.className,'board-calendar-homework');assert.equal(homework.children[0].textContent,'Praca domowa');
        assert.equal(homework.children[1].textContent,'Zadania 1-3.\n<img src=x onerror=alert(1)>');assert.equal(homework.children[1].children.length,0);
        assert.match(row.attributes['aria-label'],/praca domowa: Zadania 1-3/);
        app.view.render([{...board,homework:'Zadanie 5.'}],12);assert.equal(homework.children[1].textContent,'Zadanie 5.');
        app.view.render([{...board,homework:''}],12);assert.equal(homework.hidden,true);assert.doesNotMatch(row.attributes['aria-label'],/praca domowa/);
    }
});
test('only staff can create a board from a plus tile directly under today, including empty calendars',()=>{
    let created=0,enabled=true;
    const app=calendar(true,{initialMonth:'2026-11',onCreate:()=>{created++;},canCreate:()=>enabled});
    app.view.render([],'staff');const entries=app.day('2026-11-30').children[1],tile=entries.children[0];
    assert.equal(tile.className,'board-calendar-create');assert.equal(tile.attributes['aria-label'],'Dodaj dzisiejszą tablicę');tile.listeners.click();assert.equal(created,1);
    app.view.render([{id:'one',title:'Zajęcia',created_at:'2026-11-30T09:00:00Z'}],'staff');assert.equal(entries.children[0],tile);assert.equal(entries.children[1].dataset.board,'one');
    enabled=false;app.view.render([],'staff');assert.equal(tile.disabled,true);
    app.elements.boardCalendarPrevious.listeners.click();assert.equal(app.rows().length,0);
    const student=calendar(false,{onCreate:()=>{created++;}});student.view.render([],12);
    assert.equal(student.day('2026-11-30').children[1].children.length,0);
});
