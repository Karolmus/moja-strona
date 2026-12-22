const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../static/whiteboard-model.js'),source=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){const start=source.indexOf('    function '+name+'('),rest=source.slice(start),end=rest.slice(5).search(/\n    (?:async )?function /);return rest.slice(0,end<0?undefined:end+5);}
function context(values){const ctx={M,gesture:null,...values};vm.createContext(ctx);for(const name of ['actionTouches','settlePending','cancelPending','updateHistoryVersions'])vm.runInContext(code(name),ctx);return ctx;}

test('a move queued before creation acknowledgement keeps its local position and receives the exact version',()=>{
    const latest={x:140,y:200},second={batch:true,op_id:'move-2',items:[{id:'shape',version:0,dependsOn:'move-1'}]},first={batch:true,op_id:'move-1',items:[{id:'shape',version:0,dependsOn:'create'}]};
    const ctx=context({queue:[first,second],optimistic:new Map([['shape',latest]])});
    vm.runInContext('settlePending({op_id:"create"},[{id:"shape",version:1}]);',ctx);
    assert.equal(first.items[0].version,1);assert.equal(first.items[0].dependsOn,undefined);assert.equal(ctx.optimistic.get('shape'),latest);
    ctx.queue.shift();vm.runInContext('settlePending({op_id:"move-1"},[{id:"shape",version:2}]);',ctx);
    assert.equal(second.items[0].version,2);assert.equal(ctx.optimistic.get('shape'),latest);
    ctx.queue.shift();vm.runInContext('settlePending({op_id:"move-2"},[{id:"shape",version:3}]);',ctx);assert.equal(ctx.optimistic.size,0);
});

test('an acknowledgement during dragging resolves the active gesture rather than rebasing on an external edit',()=>{
    const item={id:'shape',version:0,dependsOn:'create'},ctx=context({queue:[],optimistic:new Map([['shape',{}]]),gesture:{items:[item]}});
    vm.runInContext('settlePending({op_id:"create"},[{id:"shape",version:7}]);',ctx);assert.equal(item.version,7);assert.equal(item.dependsOn,undefined);
});

test('a failed operation removes only dependent moves and cancels their preview',()=>{
    const unrelated={op_id:'other',id:'other-shape'},a={batch:true,op_id:'a',items:[{id:'shape',dependsOn:'create'}]},b={batch:true,op_id:'b',items:[{id:'shape',dependsOn:'a'}]};
    let cancelled=false;const ctx=context({queue:[unrelated,a,b],optimistic:new Map([['shape',{}],['other-shape',{}]]),gesture:{items:[{dependsOn:'b'}]},finishDrawing(save){assert.equal(save,false);cancelled=true;}});
    vm.runInContext('cancelPending({id:"shape",op_id:"create"});',ctx);
    assert.deepEqual(ctx.queue,[unrelated]);assert.equal(ctx.optimistic.has('shape'),false);assert.equal(ctx.optimistic.has('other-shape'),true);assert.equal(cancelled,true);
});

test('undoing a placement move preserves the ability to undo and redo creation',()=>{
    const value={type:'rect',x:10,y:20,width:50,height:40},created={id:'shape',before:null,after:value,version:1},moved={batch:true,items:[{id:'shape',before:value,after:{...value,x:50},version:2}]};
    const ctx=context({undo:[created],redo:[moved]});ctx.changes=[{id:'shape',version:3,object:structuredClone(value)}];
    vm.runInContext('updateHistoryVersions(changes);',ctx);assert.equal(created.version,3);assert.equal(moved.items[0].version,3);
    ctx.changes=[{id:'shape',version:4,object:{...value,x:99}}];vm.runInContext('updateHistoryVersions(changes);',ctx);assert.equal(created.version,3);
});

test('completed shapes retain their handles on empty clicks until another tool is chosen',()=>{
    assert.match(source,/if\(!\['pen','erase','line'\]\.includes\(value\.type\)\)selectPlacement\(objectId\)/);
    assert.match(code('selectPlacement'),/setTool\('select'\);placementSelection=key;select\(key\)/);
    assert.match(code('startDrawing'),/if\(!objectId&&event\.target!==selectionBox\)return;/);
    assert.doesNotMatch(code('startDrawing'),/setTool\('pen'\)/);
    assert.match(code('startDrawing'),/if\(tool==='select'\)\{/);
    assert.match(code('updateSelection'),/selectionIds\.has\(placementSelection\)/);
    assert.match(code('beginSelectionMove'),/dependsOn:pending\.op_id/);
});
