const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8');
function setup({staff=true,dirty=false,confirm=true,fail=false}={}){
    const calls=[],select={value:'first'},ctx={isTeacher:staff,boardId:'first',dirty:()=>dirty,rooms:[{id:'first',title:'Lekcja',created_at:'2026-11-29T10:00:00Z'},{id:'next'}],window:{confirm:()=>confirm},
        boardDate:new Intl.DateTimeFormat('pl-PL'),encodeURIComponent,uploads:0,deletingBoard:false,status(){},$:()=>select,
        request:async(path,options)=>{calls.push({path,...options});if(fail)throw new Error('offline');},
        refreshRooms:async()=>{ctx.rooms=ctx.rooms.filter(room=>room.id!=='first');},loadBoard:async id=>{calls.push({loaded:id});ctx.boardId=id;},toast:message=>calls.push({toast:message})};
    vm.createContext(ctx);const start=source.indexOf('    async function deleteCurrentBoard('),end=source.indexOf('\n    async function insertImage',start);
    vm.runInContext(source.slice(start,end),ctx);return {calls,ctx,run:()=>vm.runInContext('deleteCurrentBoard()',ctx)};
}
test('board deletion requires staff, a saved board, and explicit confirmation',async()=>{
    for(const options of [{staff:false},{dirty:true},{confirm:false}]){const app=setup(options);await app.run();assert.equal(app.calls.length,0);assert.equal(app.ctx.deletingBoard,false);}
});
test('confirmed deletion moves to the next board and releases the local busy state',async()=>{
    const app=setup();await app.run();assert.deepEqual(app.calls[0],{path:'/api/boards/first',method:'DELETE'});
    assert.deepEqual(app.calls[1],{loaded:'next'});assert.equal(app.ctx.uploads,0);assert.equal(app.ctx.deletingBoard,false);
});
test('a failed deletion keeps the selected board and allows a retry',async()=>{
    const app=setup({fail:true});await assert.rejects(app.run(),/offline/);assert.equal(app.ctx.boardId,'first');assert.equal(app.ctx.uploads,0);assert.equal(app.ctx.deletingBoard,false);
    assert.equal(app.calls.length,1);assert.match(source,/error.status===404&&!deletingBoard/);assert.match(source,/boards\?'Lista tablic'/);
});
