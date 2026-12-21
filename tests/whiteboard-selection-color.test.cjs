const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){const start=source.indexOf(`    function ${name}(`),end=source.slice(start+5).search(/\n    (?:async )?function /);assert.ok(start>=0,name);return source.slice(start,end<0?undefined:start+5+end);}
function fixture(values){
    const commits=[],toasts=[],ctx={boardId:'board',stopped:false,exporting:false,switchingStudent:false,gesture:null,uploads:0,inlineDraft:false,
        selectionIds:new Set(values.map((_,i)=>String(i))),records:new Map(values.map((object,i)=>[String(i),{object,version:i+1}])),optimistic:new Map(),queue:[],
        clone:structuredClone,id:()=> 'style-operation',toast:text=>toasts.push(text),commitBatch:action=>{if(action.items.length)commits.push(action);}};
    vm.createContext(ctx);for(const name of ['actionTouches','recolorSelection'])vm.runInContext(code(name),ctx);return {ctx,commits,toasts};
}
test('one swatch recolors selected writing, lines, shapes, math and axes without touching worksheets or erasers',()=>{
    const values=[{type:'pen',x:10,y:20,color:'#202631',points:[0,0,20,30]},
        ...['line','arrow','rect','ellipse','text','formula'].map(type=>({type,x:30,y:40,color:'#202631'})),
        {type:'diagram',shape:'axes',color:'#202631',expression:'x^2'},
        {type:'diagram',shape:'number-line',color:'#202631'},
        ...['image','header','calculator','erase'].map(type=>({type,color:'#202631'}))],before=structuredClone(values),f=fixture(values);
    f.ctx.recolorSelection('#dc2626');assert.equal(f.commits.length,1);const action=f.commits[0];assert.equal(action.style,true);assert.equal(action.batch,true);assert.equal(action.items.length,9);
    for(const item of action.items){assert.equal(item.after.color,'#dc2626');assert.equal(item.before.color,'#202631');assert.equal(item.version,Number(item.id)+1);}
    assert.equal(action.items.find(item=>item.after.shape==='axes').after.curveColor,'#dc2626');assert.deepEqual(values,before);assert.equal(f.ctx.selectionIds.size,13);
});
test('already-colored objects are a no-op, except an axes-only color still needs to recolor its default purple curve',()=>{
    const f=fixture([{type:'pen',color:'#202631'},{type:'diagram',shape:'axes',color:'#202631'}]);f.ctx.recolorSelection('#202631');assert.equal(f.commits.length,1);assert.equal(f.commits[0].items.length,1);assert.equal(f.commits[0].items[0].after.curveColor,'#202631');
    const same=fixture([{type:'pen',color:'#dc2626'},{type:'diagram',shape:'axes',color:'#dc2626',curveColor:'#dc2626'}]);same.ctx.recolorSelection('#dc2626');assert.equal(same.commits.length,0);
});
test('rapid swatch changes depend on pending saves instead of losing the latest choice or flashing an old one',()=>{
    const f=fixture([{type:'pen',color:'#202631'}]);f.ctx.optimistic.set('0',{type:'pen',color:'#dc2626'});f.ctx.queue.push({batch:true,style:true,op_id:'red',items:[{id:'0'}]});
    f.ctx.recolorSelection('#2563eb');const item=f.commits[0].items[0];assert.equal(item.dependsOn,'red');assert.equal(item.version,0);assert.equal(item.before.color,'#dc2626');assert.equal(item.after.color,'#2563eb');
    f.ctx.queue.length=0;f.ctx.recolorSelection('#15803d');assert.equal(f.commits.length,1);assert.equal(f.toasts.length,1);
});
test('color changes do not interfere with drawing, export, uploads or an unsaved inline editor',()=>{
    for(const override of [{boardId:''},{stopped:true},{exporting:true},{switchingStudent:true},{gesture:{type:'draw'}},{uploads:1},{inlineDraft:true}]){
        const f=fixture([{type:'pen',color:'#202631'}]);Object.assign(f.ctx,override);f.ctx.recolorSelection('#dc2626');assert.equal(f.commits.length,0);
    }
    const f=fixture([{type:'pen',color:'#202631'}]);for(const color of ['red','#fff','url(x)',''])f.ctx.recolorSelection(color);assert.equal(f.commits.length,0);
});
test('color previews are rendered in one batch and produce one queued operation and backup',()=>{
    const calls=[],ctx={optimistic:new Map(),clone:structuredClone,batchRendering:false,imageLayer:{},layer:{},queue:[],
        renderObject:key=>{assert.equal(ctx.batchRendering,true);calls.push(['render',key]);},sortNodes:()=>calls.push(['sort']),backupAction:()=>calls.push(['backup']),updateSelection(){},status(){},drain:()=>calls.push(['drain'])};
    vm.createContext(ctx);vm.runInContext(code('commitBatch'),ctx);const action={batch:true,style:true,items:[{id:'1',after:{type:'pen',color:'#dc2626'}},{id:'2',after:{type:'line',color:'#dc2626'}}]};ctx.commitBatch(action);
    assert.equal(ctx.queue.length,1);assert.equal(ctx.optimistic.size,2);assert.equal(calls.filter(c=>c[0]==='sort').length,2);assert.equal(calls.filter(c=>c[0]==='backup').length,1);assert.equal(ctx.batchRendering,false);
    ctx.commitBatch({items:[]});assert.equal(ctx.queue.length,1);
});
test('a single undo restores every original color and redo reapplies the chosen color without moving anything',()=>{
    const before={type:'diagram',shape:'axes',color:'#202631',x:100,y:200},after={...before,color:'#dc2626',curveColor:'#dc2626'},entry={batch:true,style:true,items:[{id:'graph',before,after,version:2}]},actions=[];
    const ctx={dirty:()=>false,stopped:false,gesture:null,exporting:false,switchingStudent:false,optimistic:new Map(),undo:[entry],redo:[],records:new Map([['graph',{object:after,version:2}]]),id:()=> 'undo-style',clone:structuredClone,commitBatch:action=>actions.push(action)};
    vm.createContext(ctx);vm.runInContext(code('historyAction'),ctx);ctx.historyAction(false);assert.equal(actions.length,1);assert.equal(actions[0].mode,'undo');assert.deepEqual(actions[0].items[0].after,before);
    ctx.redo.push(entry);ctx.historyAction(true);assert.equal(actions[1].mode,'redo');assert.deepEqual(actions[1].items[0].after,after);
});
test('graph curves, labels and asymptotes use the chosen color while old graphs retain their default colors',async()=>{
    for(const chosen of [undefined,'#dc2626']){
        const labels=[];class Group{constructor(attrs={}){this.attrs=attrs;this.children=[];}add(node){this.children.push(node);}getParent(){return {id:()=> 'graph'};}getLayer(){return {batchDraw(){}};}moveToBottom(){}}
        class Item{constructor(attrs){this.attrs=attrs;}}
        const ctx={M:require('../static/whiteboard-model.js'),Konva:{Group,Rect:Item,Line:Item,Arrow:Item,Ellipse:Item,Text:Item,Image:Item},Geometry:{primitives:()=>[{kind:'line',points:[0,1,2,3]}]},
            Theme:require('../static/whiteboard-theme.js'),darkTheme:false,exporting:false,themedNode:node=>node,
            window:{DSWhiteboardFunctions:{ensure:async()=>{},asymptotes:()=>[112],curve:()=>[[0,10,20,30]],compile:()=>({tex:'x^2'})}},functionDefinitions:()=>({}),formulaFor:async value=>{labels.push(value);return {width:100,height:20};},graphRenders:new Set(),toast:assert.fail};
        vm.createContext(ctx);vm.runInContext(code('diagramNode'),ctx);const node=ctx.diagramNode({shape:'axes',width:448,height:392,expression:'x^2',color:'#202631',...(chosen?{curveColor:chosen}:{})},{stroke:'#202631'});await Promise.all([...ctx.graphRenders]);
        const curve=node.children.find(child=>child.attrs.name==='function-curve');assert.ok(curve);assert.equal(node.children[1].attrs.stroke,'#202631');assert.equal(curve.children[0].attrs.stroke,chosen||'#7b8491');assert.equal(curve.children[1].attrs.stroke,chosen||'#702fa0');assert.equal(labels[0].color,chosen||'#702fa0');
    }
});
