const test=require('node:test'),assert=require('node:assert/strict'),M=require('../static/whiteboard-model.js');
const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync('static/whiteboard.js','utf8');
test('select all includes offscreen and pending objects but not deleted objects, and exits temporary placement',()=>{
    const start=source.indexOf('    function selectAll('),end=source.indexOf('\n    function ',start+5),selectionIds=new Set();
    const calls=[],context={boardId:'board',stopped:false,exporting:false,prepareInline:()=>true,
        finishDrawing:save=>calls.push(['finish',save]),closeInlineEditors(){},stopFollowing(){},setTool:value=>calls.push(['tool',value]),
        nodes:new Map([['visible',{}],['offscreen',{}],['pending',{}],['deleted',{}]]),optimistic:new Map([['pending',{}],['deleted',null]]),
        records:new Map([['visible',{object:{}}],['offscreen',{object:{}}],['deleted',{object:{}}]]),selectionIds,
        updateSelection(){},layer:{batchDraw(){}}};
    vm.createContext(context);vm.runInContext(source.slice(start,end)+'\nselectAll();',context);
    assert.deepEqual([...selectionIds],['visible','offscreen','pending']);assert.deepEqual(calls,[['finish',true],['tool','select']]);
    assert.match(source,/if\(\(event.ctrlKey\|\|event.metaKey\)&&!event.altKey&&event.key.toLowerCase\(\)==='a'\)\{event.preventDefault\(\);selectAll\(\);return;\}/);
    const handler=source.slice(source.indexOf('document.addEventListener("keydown"'));
    assert.ok(handler.indexOf('event.target.isContentEditable')<handler.indexOf('selectAll();'));
    assert.ok(handler.indexOf('/INPUT|TEXTAREA|SELECT/')<handler.indexOf('selectAll();'));
});
test('physical board is 250 grid cells and all viewport edges clamp correctly',()=>{
    assert.equal(M.boardWidth,7000);assert.equal(M.clampX(-20),0);assert.equal(M.clampX(5000),5000);assert.equal(M.clampX(8000),7000);
    assert.equal(M.viewX(300,1,1000),0);assert.equal(M.viewX(-10000,1,1000),-6000);
    assert.equal(M.viewX(-5000,.15,1200),75);
    assert.match(fs.readFileSync('static/whiteboard.css','utf8'),/\.board-paper\s*\{[^}]*width:7000px/);
});
test('rectangle selection normalizes every drag direction',()=>{
    assert.deepEqual(M.selectionRect({x:300,y:200},{x:20,y:40}),{x:20,y:40,width:280,height:160});
    assert.deepEqual(M.bounds({x:100,y:200,points:[0,0,-40,20,70,-50]}),{x:60,y:150,width:110,height:70});
});
test('task header, shared information and prompt are selected as one block, including older imports',()=>{
    const records=new Map([
        ['head',{order:1,object:{type:'header',groupId:'task-one',x:0,y:0,width:840,height:56}}],
        ['context',{order:2,object:{type:'image',groupId:'task-one',x:0,y:70,width:840,height:300}}],
        ['prompt',{order:3,object:{type:'image',groupId:'task-one',x:0,y:398,width:840,height:150}}],
        ['nearby',{order:3.5,object:{type:'image',x:0,y:560,width:840,height:50}}],
        ['next',{order:4,object:{type:'header',x:0,y:900,width:840,height:56}}],
        ['legacy',{order:5,object:{type:'image',x:0,y:970,width:840,height:150}}],
        ['unrelated',{order:6,object:{type:'image',x:1400,y:300,width:50,height:50}}]
    ]);
    assert.deepEqual([...M.linkedSelection(records,['prompt'])].sort(),['context','head','prompt']);
    assert.deepEqual([...M.linkedSelection(records,['nearby'])],['nearby']);
    assert.deepEqual([...M.linkedSelection(records,['legacy'])].sort(),['legacy','next']);
    assert.deepEqual([...M.linkedSelection(records,['unrelated'])],['unrelated']);
});
