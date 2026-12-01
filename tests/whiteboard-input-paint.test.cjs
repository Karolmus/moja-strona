const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){const start=source.indexOf('    function '+name+'('),end=source.indexOf('\n    function ',start+5);return source.slice(start,end);}
function fixture(){const context={Konva:{autoDrawEnabled:true},Set};vm.createContext(context);vm.runInContext(code('paintInputFrame'),context);return context;}
test('active-frame updates paint immediately once per layer and do not enqueue a second animation frame',()=>{
    const ctx=fixture(),calls=[];let version=0;
    const parent={draw(){assert.equal(ctx.Konva.autoDrawEnabled,false);calls.push(version);}};
    ctx.paintInputFrame(()=>{assert.equal(ctx.Konva.autoDrawEnabled,false);version=12;},[parent,parent,null]);
    assert.deepEqual(calls,[12]);assert.equal(ctx.Konva.autoDrawEnabled,true);
});
test('automatic drawing is restored after an update failure, a paint failure and nested rendering',()=>{
    const ctx=fixture();
    assert.throws(()=>ctx.paintInputFrame(()=>{throw Error('update');},[]),/update/);assert.equal(ctx.Konva.autoDrawEnabled,true);
    assert.throws(()=>ctx.paintInputFrame(()=>{},[{draw(){throw Error('paint');}}]),/paint/);assert.equal(ctx.Konva.autoDrawEnabled,true);
    ctx.paintInputFrame(()=>{ctx.paintInputFrame(()=>{},[]);assert.equal(ctx.Konva.autoDrawEnabled,false);},[]);assert.equal(ctx.Konva.autoDrawEnabled,true);
    ctx.Konva.autoDrawEnabled=false;ctx.paintInputFrame(()=>{},[]);assert.equal(ctx.Konva.autoDrawEnabled,false);
});
test('pen previews retain every input sample and paint in their existing scheduled frame',()=>{
    const ctx=fixture(),events=[],value={type:'pen',points:[0,0,10,5]};
    Object.assign(ctx,{draftFrame:4,gesture:{type:'draw',tool:'pen',samples:[[0,0,.5],[10,5,.6]],start:{x:0,y:0},color:'#202631',stroke:3,pressure:true},
        Ink:{inkObject(samples){assert.equal(samples,ctx.gesture.samples);return value;},inkPath:()=> 'path'},
        draft:{getChildren:()=>[{data(path){events.push(path);}}],getLayer:()=>({draw(){events.push('paint');}})},isGraphTap:()=>false,publishDraft(){events.push('publish');}});
    vm.runInContext(code('renderDraft')+'\nrenderDraft();',ctx);
    assert.deepEqual(events,['path','publish','paint']);assert.equal(ctx.draftFrame,0);assert.equal(ctx.Konva.autoDrawEnabled,true);
    assert.doesNotMatch(code('renderDraft'),/batchDraw|requestAnimationFrame/);
    assert.doesNotMatch(code('renderSelectionMove'),/batchDraw|requestAnimationFrame/);
});
