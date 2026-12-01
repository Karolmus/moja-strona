const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const V=require('../static/whiteboard-view.js'),source=fs.readFileSync('static/whiteboard.js','utf8');
const M=require('../static/whiteboard-model.js');
function fixture(){
    const data=new Map(),writes=[],timers=new Map();let sequence=0;
    const storage={getItem:key=>data.get(key)||null,setItem(key,value){writes.push([key,value]);data.set(key,value);}};
    const memory=V.create({storage:()=>storage,setTimer:fn=>{timers.set(++sequence,fn);return sequence;},clearTimer:key=>timers.delete(key)});
    return {memory,data,writes,timers,run(){for(const fn of [...timers.values()])fn();}};
}
test('last view keeps the same world location and zoom, adapting to toolbar or viewport size',()=>{
    const viewport={width:1366,left:84,top:130},position={x:-2700,y:-8200};
    for(const scale of [.15,.64,1,1.25,4]){
        const view=V.capture(position,scale,viewport),restored=V.position(view,viewport);
        assert.ok(Math.abs(restored.x-position.x)<1e-8);assert.ok(Math.abs(restored.y-position.y)<1e-8);
        const mobile={width:390,left:0,top:250},next=V.position(view,mobile);
        assert.ok(Math.abs((mobile.width/2-next.x)/scale-view.x)<1e-8);assert.ok(Math.abs((mobile.top-next.y)/scale-view.y)<1e-8);
    }
});
test('view saves are debounced and identical frames never write to storage again',()=>{
    const f=fixture();assert.equal(f.memory.open(1,'board-a'),null);
    for(let i=0;i<1000;i++)f.memory.update({x:1000+i,y:8000+i,scale:.64});
    assert.equal(f.writes.length,0);assert.equal(f.timers.size,1);f.run();assert.equal(f.writes.length,1);
    assert.deepEqual(JSON.parse(f.writes[0][1]),{x:1999,y:8999,scale:.64});
    for(let i=0;i<100;i++)f.memory.update({x:1999,y:8999,scale:.64});f.memory.flush();assert.equal(f.writes.length,1);
    f.memory.update({x:2,y:4,scale:1});f.memory.update({x:1999,y:8999,scale:.64});f.memory.flush();assert.equal(f.writes.length,1);
});
test('switching boards flushes the previous location and keeps different people and boards independent',()=>{
    const f=fixture(),a={x:100,y:8000,scale:.64},b={x:800,y:200,scale:1.25};
    f.memory.open(1,'a');f.memory.update(a);assert.equal(f.memory.open(1,'b'),null);assert.equal(f.writes.length,1);
    f.memory.update(b);assert.deepEqual(f.memory.open(1,'a'),a);assert.equal(f.writes.length,2);
    assert.equal(f.memory.open(2,'a'),null);f.memory.update(b);f.memory.flush();
    assert.deepEqual(f.memory.open(1,'a'),a);assert.deepEqual(f.memory.open(2,'a'),b);
    f.memory.open(1,'');f.memory.update(a);f.memory.flush();assert.equal(f.writes.length,3);
});
test('malformed, non-finite, oversized and out-of-range view data never breaks a board',()=>{
    const f=fixture();for(const view of [null,{},[],{x:1,y:2,scale:0},{x:1,y:2,scale:5},{x:Infinity,y:0,scale:1},{x:0,y:1000001,scale:1},{x:'1',y:0,scale:1}])assert.equal(V.valid(view),false);
    f.data.set('ds-whiteboard-view:v1:1:a','{broken');assert.equal(f.memory.open(1,'a'),null);
    f.data.set('ds-whiteboard-view:v1:1:a',JSON.stringify({x:0,y:0,scale:100}));assert.equal(f.memory.open(1,'a'),null);
    f.memory.update({x:NaN,y:0,scale:1});f.memory.flush();assert.equal(f.writes.length,0);
    const denied=V.create({storage:()=>{throw Error('Storage unavailable');},setTimer:()=>0,clearTimer(){}});
    assert.doesNotThrow(()=>{denied.open(1,'a');denied.update({x:1,y:2,scale:1});denied.flush();denied.open(1,'b');});
});
function code(name){const start=source.indexOf(`    function ${name}(`),end=source.indexOf('\n    function ',start+5);return source.slice(start,end);}
test('only a fully initialized visible board can persist its view, never export or startup defaults',()=>{
    const writes=[],ctx={viewReady:true,boardId:'a',topInitialized:true,exporting:false,restoringGeneration:-1,generation:1,$:()=>({hidden:false}),
        viewMemory:{update:view=>writes.push(view)},window:{DSWhiteboardView:V},stage:{position:()=>({x:-100,y:-900}),scaleX:()=>1,width:()=>1000},workspaceLeft:()=>0,workspaceTop:()=>100};
    vm.createContext(ctx);vm.runInContext(code('rememberBoardView'),ctx);ctx.rememberBoardView();assert.deepEqual(writes,[{x:600,y:1000,scale:1}]);
    for(const override of [{viewReady:false},{boardId:''},{topInitialized:false},{exporting:true},{restoringGeneration:1},{$:()=>({hidden:true})}]){
        const before={...ctx};Object.assign(ctx,override);ctx.rememberBoardView();assert.equal(writes.length,1);Object.assign(ctx,before);
    }
    assert.match(source,/addEventListener\('pagehide',[\s\S]*?rememberBoardView\(\);viewMemory.flush\(\)/);
});
test('an active pan or stroke is not replaced when a saved view finishes loading',()=>{
    const calls=[],view={x:100,y:8000,scale:.64},ctx={openingView:view,gesture:{type:'pan'},setRememberedView:value=>calls.push(value)};
    vm.createContext(ctx);vm.runInContext(code('restoreRememberedView'),ctx);assert.equal(ctx.restoreRememberedView(),false);assert.equal(ctx.openingView,null);assert.equal(calls.length,0);
    ctx.gesture=null;ctx.openingView=view;assert.equal(ctx.restoreRememberedView(),true);assert.deepEqual(calls,[view]);
});
test('a board without local history opens at the latest actual work, not the last imported worksheet',()=>{
    let position;const ctx={openingView:null,gesture:null,M,records:new Map([
        ['note',{version:2,object:{type:'text',x:200,y:8000,width:400,height:40,fontSize:24,text:'Koniec zajęć'}}],
        ['old',{version:1,object:{type:'text',x:200,y:0,fontSize:24,text:'Początek'}}],
        ['sheet',{version:99,object:{type:'image',x:200,y:20000,width:840,height:600}}],
        ['erased',{version:100,object:null}]]),stage:{scaleX:()=>1,width:()=>1200,height:()=>900,position:value=>{position=value;}},workspaceTop:()=>100,workspaceLeft:()=>0};
    vm.createContext(ctx);vm.runInContext(code('restoreRememberedView'),ctx);assert.equal(ctx.restoreRememberedView(),true);assert.equal(position.x,200);assert.equal(position.y,-7555);
    ctx.records.delete('note');ctx.records.delete('old');assert.equal(ctx.restoreRememberedView(),false);
});
