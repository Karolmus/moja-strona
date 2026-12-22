const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
function code(name){const start=source.indexOf(`    function ${name}(`),end=source.indexOf('\n    function ',start+5);assert.ok(start>=0);return source.slice(start,end);}
function fixture(){
    const calls=[],dialog={open:false,showModal(){this.open=true;},close(){this.open=false;}},frame={contentDocument:{URL:'about:blank'},contentWindow:{location:{replace:url=>calls.push(['frame',url])}}},canvas={focus:options=>calls.push(['focus',options])};
    const history={state:{existing:1},pushState(state){this.state=state;calls.push(['push',state]);},back(){this.state={existing:1};calls.push(['back']);}};
    const ctx={isTeacher:true,boardId:'board-1',ownerId:42,switchingStudent:false,stopped:false,spaceHeld:true,history,
        $:id=>id==='studentWorkDialog'?dialog:id==='studentWorkFrame'?frame:canvas,finishDrawing:save=>calls.push(['finish',save])};
    vm.createContext(ctx);for(const name of ['openStudentWork','closeStudentWork','studentWorkHistoryChanged','restoreStudentWorkFrame'])vm.runInContext(code(name),ctx);
    return {ctx,calls,dialog,history,frame};
}
test('student work opens over the existing board, with one return history entry and no iframe history entry',()=>{
    const f=fixture();f.ctx.openStudentWork();assert.equal(f.dialog.open,true);assert.equal(f.ctx.spaceHeld,false);
    assert.equal(f.history.state.existing,1);assert.equal(f.history.state.studentWorkBoard,'board-1');
    assert.deepEqual(f.calls.filter(call=>call[0]==='frame'),[['frame','admin.html?board_student=42']]);
    f.ctx.openStudentWork();assert.equal(f.calls.filter(call=>call[0]==='push').length,1);
    assert.match(html,/id="returnToBoard"[^>]*>[\s\S]*?Wróć do tablicy/);
    assert.doesNotMatch(code('openStudentWork')+code('closeStudentWork'),/loadBoard\(|setTool\(|stage\./);
});
test('return, browser back and forward keep the same board without adding a loop to browser history',()=>{
    const f=fixture();f.ctx.openStudentWork();f.dialog.open=false;f.ctx.closeStudentWork();assert.equal(f.calls.filter(call=>call[0]==='back').length,1);
    f.ctx.studentWorkHistoryChanged();assert.equal(f.dialog.open,false);
    f.history.state={studentWorkBoard:'board-1'};f.ctx.studentWorkHistoryChanged();assert.equal(f.dialog.open,true);assert.equal(f.calls.filter(call=>call[0]==='push').length,1);
    f.history.state=null;f.ctx.studentWorkHistoryChanged();assert.equal(f.dialog.open,false);f.ctx.closeStudentWork();assert.equal(f.calls.filter(call=>call[0]==='back').length,1);
    assert.equal(f.calls.filter(call=>call[0]==='frame').at(-1)[1],'about:blank');
});
test('students and inactive board sessions cannot open teacher homework inspection',()=>{
    for(const override of [{isTeacher:false},{boardId:''},{ownerId:null},{switchingStudent:true},{stopped:true}]){
        const f=fixture();Object.assign(f.ctx,override);f.ctx.openStudentWork();assert.equal(f.calls.length,0);assert.equal(f.dialog.open,false);
    }
});
test('a late iframe restore or dialog close event cannot blank a reopened student work view',()=>{
    const f=fixture();f.ctx.openStudentWork();f.calls.length=0;f.ctx.closeStudentWork();assert.equal(f.calls.length,0);
    f.ctx.restoreStudentWorkFrame();assert.deepEqual(f.calls,[['frame','admin.html?board_student=42']]);
    f.frame.contentDocument.URL='http://localhost/admin.html?board_student=42';f.ctx.restoreStudentWorkFrame();assert.equal(f.calls.length,1);
    f.frame.contentDocument=null;f.ctx.restoreStudentWorkFrame();assert.equal(f.calls.length,1);
    f.dialog.open=false;f.frame.contentDocument={URL:'about:blank'};f.ctx.restoreStudentWorkFrame();assert.equal(f.calls.length,1);
});
test('P summons once per press, without overriding typing, dialogs or Ctrl/Cmd+P',()=>{
    const first=source.indexOf('        document.addEventListener("keydown",event=>{'),last=source.indexOf('        document.addEventListener("keyup"',first);
    let handler,calls=0,prevented=0,dialogOpen=false;
    const ctx={stopped:false,switchingStudent:false,$:()=>({hidden:true}),document:{querySelector:()=>dialogOpen?{}:null,addEventListener:(_type,fn)=>{handler=fn;}},arrowPan:{stop(){}},panWithArrow:()=>false,summonStudent:()=>{calls++;},toolKeys:{}};
    vm.createContext(ctx);vm.runInContext(source.slice(first,last),ctx);
    const event=override=>({key:'p',code:'KeyP',repeat:false,ctrlKey:false,metaKey:false,altKey:false,preventDefault(){prevented++;},target:{tagName:'DIV',isContentEditable:false,closest:()=>null},...override});
    handler(event());handler(event({key:'P'}));assert.equal(calls,2);assert.equal(prevented,2);
    handler(event({repeat:true}));assert.equal(calls,2);
    handler(event({ctrlKey:true}));handler(event({metaKey:true}));assert.equal(calls,2);
    handler(event({target:{tagName:'INPUT'}}));handler(event({target:{tagName:'DIV',isContentEditable:true}}));assert.equal(calls,2);
    dialogOpen=true;handler(event());assert.equal(calls,2);
    assert.match(html,/id="summonStudent"[^>]*data-shortcut="p"[^>]*aria-keyshortcuts="P"/);
});
