const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync('static/whiteboard-homework.js','utf8');
function app(teacher=true,request=async()=>({board:{id:'one',title:'Funkcje',homework:'Zadanie 2.',homework_version:4}})){
    const nodes=new Map(),$=id=>{
        if(!nodes.has(id))nodes.set(id,{value:'',dataset:{},open:false,hidden:false,listeners:{},attrs:{},textContent:'',disabled:false,
            setAttribute(key,value){this.attrs[key]=value;},getAttribute(key){return this.attrs[key];},focus(){this.focused=!this.disabled;},
            addEventListener(key,listener){this.listeners[key]=listener;},showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();}});
        return nodes.get(id);
    };
    let current='one';const saved=[],context={document:{getElementById:$},window:{addEventListener(){}},encodeURIComponent};
    vm.createContext(context);vm.runInContext(code,context);
    const panel=context.window.DSWhiteboardHomework.bind({request,board:()=>current,teacher,onSaved:room=>saved.push(room)});
    const flush=()=>new Promise(resolve=>setImmediate(resolve));
    return {$,panel,saved,flush,board:id=>{current=id;}};
}
test('teacher homework editor loads fresh data and preserves typed work during background polling',async()=>{
    const a=app();a.panel.sync({id:'one',homework:''});assert.equal(a.$('showHomework').hidden,false);assert.equal(a.$('showHomework').attrs['aria-label'],'Zadaj pracę domową');
    a.$('showHomework').listeners.click();await a.flush();assert.equal(a.$('homeworkText').value,'Zadanie 2.');assert.equal(a.$('homeworkText').focused,true);
    a.$('homeworkText').value='Mój szkic.';a.panel.sync({id:'one',homework:'Inny nauczyciel.'});assert.equal(a.$('homeworkText').value,'Mój szkic.');
    a.panel.reset();assert.equal(a.$('homeworkDialog').open,false);assert.equal(a.$('showHomework').hidden,true);
});
test('students can read homework but never submit the teacher form',async()=>{
    const a=app(false);a.panel.sync({id:'one',homework:''});assert.equal(a.$('showHomework').hidden,true);
    a.panel.sync({id:'one',homework:'Zadanie 2.'});assert.equal(a.$('showHomework').hidden,false);a.$('showHomework').listeners.click();await a.flush();
    assert.equal(a.$('homeworkText').hidden,true);assert.equal(a.$('saveHomework').hidden,true);assert.equal(a.$('homeworkReadout').textContent,'Zadanie 2.');
    await a.$('homeworkForm').listeners.submit({preventDefault(){}});assert.equal(a.saved.length,0);
    a.panel.sync({id:'one',homework:'Zadania 4 i 5.'});assert.equal(a.$('homeworkReadout').textContent,'Zadania 4 i 5.');
});
test('save sends only homework with its version, reports errors without losing drafts, and closes after success',async()=>{
    const calls=[];let fail=true;
    const a=app(true,async(path,options)=>{
        if(!options)return {board:{id:'one',title:'Funkcje',homework:'Zadanie 2.',homework_version:4}};
        calls.push([path,options]);if(fail)throw new Error('Brak połączenia.');return {board:{id:'one',homework:'Zadanie 3.',homework_version:5}};
    });
    a.$('showHomework').listeners.click();await a.flush();a.$('homeworkText').value='Zadanie 3.';
    await a.$('homeworkForm').listeners.submit({preventDefault(){}});assert.equal(a.$('homeworkDialog').open,true);assert.equal(a.$('homeworkText').value,'Zadanie 3.');assert.equal(a.$('homeworkError').textContent,'Brak połączenia.');assert.equal(a.$('saveHomework').disabled,false);
    fail=false;await a.$('homeworkForm').listeners.submit({preventDefault(){}});
    assert.equal(a.$('homeworkDialog').open,false);assert.equal(a.saved.length,1);assert.equal(calls[0][0],'/api/boards/one/homework');assert.equal(calls[0][1].method,'PATCH');
    assert.deepEqual(JSON.parse(calls[0][1].body),{homework:'Zadanie 3.',expected_version:4});
});
test('stale saves preserve the draft and require an explicit reload before retrying',async()=>{
    const a=app(true,async(_path,options)=>{if(options)throw Object.assign(new Error('Wczytaj aktualną wersję.'),{status:409});return {board:{id:'one',title:'Funkcje',homework:'Zapisana praca.',homework_version:1}};});
    a.$('showHomework').listeners.click();await a.flush();a.$('homeworkText').value='Lokalny szkic.';await a.$('homeworkForm').listeners.submit({preventDefault(){}});
    assert.equal(a.$('homeworkText').value,'Lokalny szkic.');assert.equal(a.$('saveHomework').disabled,true);assert.equal(a.$('reloadHomework').hidden,false);
    a.$('reloadHomework').listeners.click();await a.flush();assert.equal(a.$('homeworkText').value,'Zapisana praca.');assert.equal(a.$('saveHomework').disabled,false);
});
test('a late response cannot reopen homework or put a previous students work on a new board',async()=>{
    let finish;const a=app(true,()=>new Promise(resolve=>{finish=resolve;}));a.$('showHomework').listeners.click();a.panel.reset();a.board('two');
    finish({board:{id:'one',title:'Stara tablica',homework:'Nie ten uczeń.',homework_version:1}});await a.flush();
    assert.equal(a.$('homeworkDialog').open,false);assert.equal(a.$('homeworkText').value,'');
});
test('a new lesson displays its immediate predecessors homework without opening a dialog',async()=>{
    const previous={id:'old',title:'Funkcja liniowa',created_at:'2026-12-01T10:00:00Z',homework:'Zadania 4 i 5.\nPrześlij zdjęcie.'};
    const a=app(false,async()=>({board:{id:'one',homework:''},previous_homework:previous}));
    await a.panel.loadPrevious();assert.equal(a.$('previousHomeworkNotice').hidden,false);assert.equal(a.$('previousHomeworkText').textContent,previous.homework);
    assert.match(a.$('previousHomeworkTopic').textContent,/Funkcja liniowa/);assert.equal(a.$('homeworkDialog').open,false);assert.equal(a.$('showHomework').hidden,false);
    a.$('dismissPreviousHomework').listeners.click();assert.equal(a.$('previousHomeworkNotice').hidden,true);
    a.$('showHomework').listeners.click();await a.flush();assert.equal(a.$('previousHomeworkReadout').textContent,previous.homework);
    assert.equal(a.$('previousHomeworkNotice').hidden,true);a.panel.reset();assert.equal(a.$('previousHomeworkReadout').textContent,'Brak pracy domowej.');
});
test('empty previous homework does not revive an older assignment and stale responses cannot leak between boards',async()=>{
    const a=app(false,async()=>({board:{id:'one',homework:''},previous_homework:{id:'old',homework:''}}));
    await a.panel.loadPrevious();assert.equal(a.$('previousHomeworkNotice').hidden,true);assert.equal(a.$('showHomework').hidden,true);
    let finish;const b=app(true,()=>new Promise(resolve=>{finish=resolve;}));const pending=b.panel.loadPrevious();b.panel.reset();b.board('two');
    finish({board:{id:'one'},previous_homework:{homework:'Inny uczeń.'}});await pending;
    assert.equal(b.$('previousHomeworkNotice').hidden,true);assert.equal(b.$('previousHomeworkText').textContent,'');
});
test('last-five-minute homework suggestions are drafts, fetched once per hour and never shown to students',async()=>{
    const calls=[],draft='MP · Lekcja 9 · praca domowa: 1–4';
    const request=async path=>{calls.push(path);return path.endsWith('homework-suggestion')?{suggestion:draft}:{board:{id:'one',title:'Funkcje',homework:'',homework_version:0}};};
    const a=app(true,request);a.panel.reset();
    await a.panel.tick(false,'10');assert.equal(calls.length,0);
    await a.panel.tick(true,'10');await a.panel.tick(true,'10');assert.equal(calls.length,1);
    assert.equal(a.$('homeworkSuggestionNotice').hidden,false);assert.equal(a.$('homeworkSuggestionText').textContent,draft);assert.equal(a.saved.length,0);
    a.$('reviewHomeworkSuggestion').listeners.click();await a.flush();assert.equal(a.$('homeworkText').value,draft);
    a.$('homeworkText').value='Mój wybór';a.panel.sync({id:'one',homework:''});assert.equal(a.$('homeworkText').value,'Mój wybór');
    a.panel.sync({id:'one',homework:'Zapisana praca'});await a.panel.tick(true,'11');assert.equal(a.$('homeworkSuggestionNotice').hidden,true);
    const student=app(false,request),before=calls.length;await student.panel.tick(true,'11');assert.equal(calls.length,before);
});
test('late homework suggestions cannot appear on another students board',async()=>{
    let finish;const a=app(true,()=>new Promise(resolve=>finish=resolve));
    const pending=a.panel.tick(true,'10');a.panel.reset();a.board('two');finish({suggestion:'Nie ten uczeń'});await pending;
    assert.equal(a.$('homeworkSuggestionNotice').hidden,true);assert.equal(a.$('homeworkSuggestionText').textContent,'');
});
