const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard-materials.js','utf8'),first=source.indexOf('        function clearLastTask('),last=source.indexOf('        async function loadExams(',first);
function app(){
    let board='a',owner=1;const requests=[],nodes=new Map();
    const $=id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,textContent:'',value:''});return nodes.get(id);};
    $('materialSource').value='lesson';$('lessonCourse').value='mp';$('lessonFrom').value='1.png';$('lessonTo').value='5.png';
    const ctx={lastTaskVersion:0,selectionEdit:0,$,URLSearchParams,Date,options:{board:()=>board,owner:()=>owner,endpoint:()=>'/api/boards/'+board,
        request:url=>new Promise((resolve,reject)=>requests.push({url,resolve,reject}))}};
    vm.createContext(ctx);vm.runInContext(source.slice(first,last),ctx);
    return {$,ctx,requests,setBoard:value=>board=value,setOwner:value=>owner=value,load:auto=>ctx.loadLastTask(auto)};
}
const task={title:'Lekcja 9 - zadanie domowe 4.1',board_title:'Funkcja kwadratowa',created_at:'2026-12-01T10:00:00Z'};
test('the course picker shows the original task header and lesson date without changing the selected range',async()=>{
    const a=app(),pending=a.load();assert.equal(a.$('lastLessonTask').hidden,true);assert.equal(a.requests[0].url,'/api/boards/a/last-lesson-task?course=mp');
    a.requests[0].resolve({task});await pending;
    assert.equal(a.$('lastLessonTask').hidden,false);assert.equal(a.$('lastLessonTaskTitle').textContent,'MP · '+task.title);
    assert.match(a.$('lastLessonTaskBoard').textContent,/Funkcja kwadratowa/);assert.match(a.$('lastLessonTaskBoard').textContent,/2026/);
    assert.equal(a.$('lessonFrom').value,'1.png');assert.equal(a.$('lessonTo').value,'5.png');
});
test('late hints cannot reveal the previous student, board, course or another source',async()=>{
    for(const change of [a=>a.setBoard('b'),a=>a.setOwner(2),a=>a.$('lessonCourse').value='eo',a=>a.$('materialSource').value='exam',a=>a.ctx.clearLastTask()]){
        const a=app(),pending=a.load();change(a);a.requests[0].resolve({task});await pending;assert.equal(a.$('lastLessonTask').hidden,true);
    }
    const a=app(),first=a.load();a.$('lessonCourse').value='eo';const second=a.load();
    a.requests[1].resolve({task:{...task,title:'Lekcja 1 - zadanie 2'}});await second;
    a.requests[0].resolve({task});await first;assert.equal(a.$('lastLessonTaskTitle').textContent,'EO · Lekcja 1 - zadanie 2');
});
test('empty history, failed optional requests and a missing student never block the picker or keep stale hints',async()=>{
    for(const respond of [request=>request.resolve({task:null}),request=>request.reject(new Error('offline'))]){
        const a=app();a.$('lastLessonTask').hidden=false;a.$('lastLessonTaskTitle').textContent='Old student';const pending=a.load();respond(a.requests[0]);await pending;
        assert.equal(a.$('lastLessonTask').hidden,true);assert.equal(a.$('lastLessonTaskTitle').textContent,'');
    }
    for(const change of [a=>a.setBoard(''),a=>a.setOwner(null)]){const a=app();change(a);await a.load();assert.equal(a.requests.length,0);}
});
test('a continuation preselects the proposed task, but never overrides a manual change or another board',async()=>{
    for(const edit of [false,true]){
        const a=app(),chosen=[];a.ctx.catalog=[{course:'mp',number:9}];a.ctx.fillLessons=proposal=>chosen.push(proposal);
        const pending=a.load();if(edit)a.ctx.selectionEdit++;
        const suggestion={lesson:9,section:'zadania',file:'8.png',label:'8',worked_title:'Lekcja 9 - zadanie 7'};
        a.requests[0].resolve({task:{...task,suggestion}});await pending;
        assert.equal(chosen.length,edit?0:1);assert.match(a.$('lessonSuggestion').textContent,/lekcja 9, od zadania 8/);
        assert.equal(a.$('lastLessonTaskLabel').textContent,'Ostatnie zapiski');assert.match(a.$('lastLessonTaskTitle').textContent,/zadanie 7/);
    }
});
test('opening the picker detects EO history even when the previous course was MP',async()=>{
    const a=app(),chosen=[];a.ctx.catalog=[{course:'eo',number:3}];a.ctx.fillLessons=proposal=>chosen.push(proposal);
    const pending=a.load(true);assert.match(a.requests[0].url,/course=auto/);
    a.requests[0].resolve({task:{...task,course:'eo',suggestion:{lesson:3,file:'8.png',label:'8',section:'zadania'}}});await pending;
    assert.equal(a.$('lessonCourse').value,'eo');assert.equal(chosen.length,1);assert.match(a.$('lastLessonTaskTitle').textContent,/^EO/);
});
test('hints refresh on opening, course changes, successful imports and board resets, never on sync polls',()=>{
    assert.match(source,/if\(source==='lesson'\)void loadLastTask\(true\)/);
    assert.match(source,/fillLessons\(\);void loadLastTask\(\)/);
    assert.match(source,/if\(source==='lesson'&&source===\$\('materialSource'\)\.value\)void loadLastTask\(\)/);
    assert.match(source,/reset\(\)\{clearLastTask\(\)/);
    const board=fs.readFileSync('static/whiteboard.js','utf8'),poll=board.slice(board.indexOf('    async function poll('),board.indexOf('    async function loadBoard('));
    assert.doesNotMatch(poll,/last-lesson-task|loadLastTask/);
    assert.match(fs.readFileSync('tablica.html','utf8'),/id="lastLessonTask"[^>]*hidden/);
});
