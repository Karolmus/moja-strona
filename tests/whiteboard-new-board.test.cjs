const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
function fixture(overrides={}){
    const calls=[],ctx={isTeacher:true,switchingStudent:false,stopped:false,gesture:null,pinch:null,ownerId:8,boardId:'',rooms:[{id:'old'}],creatingBoard:false,
        location:{href:'https://example.test/tablica.html'},URL,dirty:()=>false,status:()=>calls.push(['busy',ctx.switchingStudent]),toast:text=>calls.push(['toast',text]),
        loadBoard:async id=>calls.push(['open',id]),roomPicker:{rooms:(...args)=>calls.push(['rooms',...args])},
        history:{replaceState:(_data,_title,url)=>{ctx.location.href=String(url);}},$:id=>({querySelector:()=>({focus:()=>calls.push(['focus',id])})}),...overrides};
    vm.createContext(ctx);const start=source.indexOf('    async function beginNewBoard('),end=source.indexOf('\n    function renderLibrary',start);
    vm.runInContext(source.slice(start,end),ctx);return {ctx,calls};
}
test('calendar creation opens an empty workspace before choosing an owner and never posts an unassigned board',async()=>{
    const {ctx,calls}=fixture();await ctx.beginNewBoard();
    assert.deepEqual(calls.find(call=>call[0]==='open'),['open','']);assert.equal(ctx.ownerId,null);assert.equal(ctx.rooms.length,0);assert.equal(ctx.creatingBoard,true);
    assert.equal(ctx.switchingStudent,false);assert.equal(new URL(ctx.location.href).searchParams.get('new'),'1');
    assert.deepEqual(calls.at(-1),['focus','studentList']);assert.doesNotMatch(ctx.beginNewBoard.toString(),/request\(/);
});
test('new board preparation refuses students, disconnected sessions and pending edits',async()=>{
    for(const overrides of [{isTeacher:false},{stopped:true},{switchingStudent:true},{dirty:()=>true},{gesture:{}},{pinch:{}}]){
        const {ctx,calls}=fixture(overrides);await ctx.beginNewBoard();assert.equal(calls.some(call=>call[0]==='open'),false);assert.equal(ctx.ownerId,8);assert.equal(ctx.creatingBoard,false);
    }
});
test('repeated creation cannot open two simultaneous preparations',async()=>{
    let release,count=0;const {ctx}=fixture({loadBoard:()=>{count++;return new Promise(resolve=>{release=resolve;});}});
    const pending=ctx.beginNewBoard();await ctx.beginNewBoard();assert.equal(count,1);release();await pending;assert.equal(ctx.switchingStudent,false);
});
test('failed workspace preparation restores controls and does not enter creation mode',async()=>{
    const {ctx}=fixture({loadBoard:async()=>{throw new Error('Failure');}});await assert.rejects(ctx.beginNewBoard(),/Failure/);
    assert.equal(ctx.switchingStudent,false);assert.equal(ctx.creatingBoard,false);assert.equal(ctx.ownerId,8);
});
test('student selection creates the board only in preparation mode and creation URLs are staff-only',()=>{
    assert.match(source,/student:student=>creatingBoard\?newStudentBoard\(student\):switchStudent\(student\)/);
    assert.match(source,/!requested&&isTeacher&&new URLSearchParams\(location.search\).get\('new'\)==='1'/);
    assert.match(source,/url.searchParams.delete\('new'\)/);
    assert.match(source,/\$\("chooseBoardStudent"\).hidden=!isTeacher\|\|!creatingBoard\|\|!students.length/);
    assert.match(html,/id="chooseBoardStudent"[^>]+role="status" hidden/);
});
