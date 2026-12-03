const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../static/whiteboard-model.js'),js=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){const start=js.indexOf(`    function ${name}(`),end=js.indexOf('\n    function ',start+5);assert.ok(start>=0,name);return js.slice(start,end);}
test('all predefined functions reopen their own parameters without redundant object metadata',async()=>{
    const {compile}=await import('../tools/math-answers/graph-entry.js');
    for(const mode of ['linear','quadratic','exponential','logarithmic','homographic','sin','cos','tan']){
        const parameters=M.graphParameters(mode),expression=M.graphExpression(mode,parameters.defaults),preset=M.graphPreset(expression);
        assert.equal(preset.mode,mode,expression);assert.deepEqual(preset.coefficients.slice(0,parameters.defaults.length),parameters.defaults);
        assert.equal(M.graphExpression(mode,preset.coefficients),expression);assert.ok(Number.isFinite(compile(expression).at(1.2)));
    }
    for(const [mode,fn] of [['sin',Math.sin],['cos',Math.cos],['tan',Math.tan]]){
        const expression=M.graphExpression(mode,['-1/2','2','0,25','3']),preset=M.graphPreset(expression);
        assert.equal(preset.mode,mode);assert.deepEqual(preset.coefficients,['-1/2','2','0.25','3']);
        assert.ok(Math.abs(compile(expression).at(.5)-(-.5*fn(.5)+3))<1e-10);
        assert.equal(M.graphPreset(`${mode}(x)`).mode,mode);
        assert.throws(()=>M.graphExpression(mode,['1','x','0','0']));
    }
    assert.equal(M.graphPreset('1/x').mode,'homographic');
    assert.equal(compile(M.graphExpression('homographic',['2','1','-3'])).at(3),-2);
    assert.equal(M.graphPreset('sin(x)+x').mode,'custom');assert.equal(M.graphPreset('cos(x^2)').mode,'custom');
});
test('double-click edits with pen, hand or selection, preserving record version and discarding only its pending taps',()=>{
    for(const tool of ['pen','hand','select']){
        const calls=[],record={object:{type:'diagram',shape:'axes',expression:'sin(x)'},version:7};
        const ctx={isTeacher:true,boardId:'board',stopped:false,exporting:false,switchingStudent:false,tool,records:new Map([['graph',record]]),optimistic:new Map(),graphEditing:null,
            graphClickDrafts:new Map([['tap',{drawing:{graphClick:'graph'}}],['other',{drawing:{graphClick:'other-graph'}}]]),prepareInline:()=>true,
            settleGraphClick:(...args)=>calls.push(['settle',...args]),finishDrawing:save=>calls.push(['finish',save]),setTool:tool=>calls.push(['tool',tool]),select:key=>calls.push(['select',key]),openGraph:value=>calls.push(['edit',value]),clone:structuredClone};
        vm.createContext(ctx);vm.runInContext(code('editGraphObject'),ctx);assert.equal(ctx.editGraphObject('graph'),true);
        assert.deepEqual(calls.slice(0,4),[['settle','tap',true],['finish',false],['tool','select'],['select','graph']]);assert.equal(calls[4][1].id,'graph');assert.equal(calls[4][1].version,7);
        ctx.isTeacher=false;calls.length=0;assert.equal(ctx.editGraphObject('graph'),false);assert.equal(calls.length,0);
        ctx.isTeacher=true;ctx.tool='eraser';assert.equal(ctx.editGraphObject('graph'),false);
    }
});
test('taps on graphs remain visible locally and settle once, while cancellation never saves extra ink',()=>{
    const timers=[],calls=[],ctx={graphClickDrafts:new Map(),generation:2,stopped:false,setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout(){},inkLayer:{batchDraw(){}},
        live:{update:patch=>calls.push(['live',patch])},publishDraft:()=>calls.push(['publish']),commit:()=>calls.push(['commit']),status(){}};
    vm.createContext(ctx);for(const name of ['settleGraphClick','deferGraphClick','flushGraphClicks'])vm.runInContext(code(name),ctx);
    let destroyed=0;ctx.deferGraphClick({draftId:'one'},{type:'pen'},{destroy(){destroyed++;}});assert.equal(ctx.graphClickDrafts.size,1);assert.equal(destroyed,0);assert.equal(calls.length,0);
    ctx.flushGraphClicks();timers[0]();assert.equal(destroyed,1);assert.equal(calls.filter(call=>call[0]==='commit').length,1);
    ctx.deferGraphClick({draftId:'two'},{type:'pen'},{destroy(){destroyed++;}});ctx.settleGraphClick('two',true);timers[1]();assert.equal(destroyed,2);assert.equal(calls.filter(call=>call[0]==='commit').length,1);
    ctx.deferGraphClick({draftId:'old'},{type:'pen'},{destroy(){destroyed++;}});ctx.generation++;timers[2]();assert.equal(calls.filter(call=>call[0]==='commit').length,1);
});
test('a real stroke or stylus tap is never delayed by double-click detection',()=>{
    const ctx={stage:{scaleX:()=>2}};vm.createContext(ctx);vm.runInContext(code('isGraphTap'),ctx);
    assert.equal(ctx.isGraphTap({samples:[[0,0],[1,0]],graphClick:'plot'}),true);
    assert.equal(ctx.isGraphTap({samples:[[0,0],[2,0],[0,0]],graphClick:'plot'}),false);
    assert.equal(ctx.isGraphTap({samples:[[0,0]],graphClick:null}),false);
    assert.match(code('startDrawing'),/graphClick:isTeacher&&tool==='pen'&&event.evt.pointerType==='mouse'/);
    assert.match(code('renderDraft'),/if\(!isGraphTap\(drawing\)\)publishDraft/);
});
test('native double-click requires two pen taps and never opens while drawing real strokes',()=>{
    const handler=js.match(/addEventListener\('dblclick',(event=>\{[\s\S]*?\n        \})\);/)[1],calls=[];
    const ctx={isTeacher:true,tool:'pen',stage:{container:()=>({getBoundingClientRect:()=>({left:0,top:0})})},graphAt:()=> 'plot',graphClickDrafts:new Map(),editGraphObject:key=>{calls.push(key);return true;}};
    vm.createContext(ctx);const onDoubleClick=vm.runInContext(`(${handler})`,ctx),event={button:0,clientX:0,clientY:0,preventDefault(){},stopPropagation(){}};
    onDoubleClick(event);assert.equal(calls.length,0);
    ctx.graphClickDrafts.set('first',{drawing:{graphClick:'plot'}});onDoubleClick(event);assert.equal(calls.length,0);
    ctx.graphClickDrafts.set('second',{drawing:{graphClick:'other'}});onDoubleClick(event);assert.equal(calls.length,0);
    ctx.graphClickDrafts.set('second',{drawing:{graphClick:'plot'}});onDoubleClick(event);assert.deepEqual(calls,['plot']);
    ctx.tool='hand';ctx.graphClickDrafts.clear();onDoubleClick(event);assert.equal(calls.length,2);
});
test('graph hit testing excludes ink and uses the plotted rectangle in its rotated local coordinate system',()=>{
    let transforms=0;const node=(kind,point)=>({getAttr:()=>kind,isVisible:()=>true,getAbsoluteTransform:()=>{transforms++;return {copy(){return this;},invert(){return this;},point:()=>point};}});
    const ctx={nodes:new Map([['ink',node('pen')],['first',node('diagram',{x:40,y:20})],['top',node('diagram',{x:50,y:20})],['outside',node('diagram',{x:-1,y:20})]]),optimistic:new Map(),records:new Map([
        ['first',{object:{shape:'axes',width:100,height:100},order:2}],['top',{object:{shape:'axes',width:100,height:100},order:3}],['outside',{object:{shape:'axes',width:100,height:100},order:4}]])};
    vm.createContext(ctx);vm.runInContext(code('graphAt'),ctx);assert.equal(ctx.graphAt({x:100,y:100}),'top');assert.equal(transforms,3);
});
test('a stationary selection click never snaps or writes an off-grid graph',()=>{
    let snapped=0,position;
    const ctx={gesture:{type:'selection-move',last:{x:50,y:50},start:{x:50,y:50},left:3720,right:4168,top:280,parents:new Map(),box:{x:3720,y:280,width:448,height:392},items:[{id:'plot',before:{type:'diagram',shape:'axes',x:3720,y:280,width:448,height:392}}]},
        stage:{scaleX:()=>1},boardTop:0,M:{...M,snapDiagram:value=>{snapped++;return M.snapDiagram(value);}},round:n=>Math.round(n*100)/100,paintInputFrame:fn=>fn(),nodes:new Map([['plot',{position:p=>{position=p;}}]]),updatePhoto(){},positionCalculator(){},selectionBox:{setAttrs(){},moveToTop(){}},imageLayer:{},layer:{}};
    vm.createContext(ctx);vm.runInContext(code('renderSelectionMove'),ctx);ctx.renderSelectionMove();assert.equal(snapped,0);assert.equal(ctx.gesture.dx,0);assert.equal(ctx.gesture.dy,0);assert.equal(position.x,3720);
    ctx.gesture.last.x+=14;ctx.renderSelectionMove();assert.equal(snapped,1);assert.notEqual(ctx.gesture.dx,0);
});
test('double-clicking a vector opens its name and coordinates without writing or removing unrelated taps',()=>{
    for(const tool of ['pen','hand','select']){
        const calls=[],ctx={isTeacher:true,boardId:'test',stopped:false,exporting:false,switchingStudent:false,tool,records:new Map([['vector',{object:{type:'arrow',vectorName:'v'}}]]),optimistic:new Map(),prepareInline:()=>true,
            graphClickDrafts:new Map([['tap',{drawing:{graphClick:'vector'}}],['other',{drawing:{graphClick:'plot'}}]]),settleGraphClick:(...args)=>calls.push(['settle',...args]),finishDrawing:save=>calls.push(['finish',save]),setTool:tool=>calls.push(['tool',tool]),select:key=>calls.push(['select',key]),$:()=>({focus:()=>calls.push(['focus']),select:()=>calls.push(['text-selection'])})};
        vm.createContext(ctx);vm.runInContext(code('editVectorObject'),ctx);assert.equal(ctx.editVectorObject('vector'),true);
        assert.deepEqual(calls,[['settle','tap',true],['finish',false],['tool','select'],['select','vector'],['focus'],['text-selection']]);
        ctx.tool='eraser';calls.length=0;assert.equal(ctx.editVectorObject('vector'),false);assert.equal(calls.length,0);
    }
});
test('vector double-click hit testing follows the actual arrow and label instead of the whole enclosing rectangle',()=>{
    const value={type:'arrow',vectorName:'v',points:[0,0,200,100],stroke:2},node={getAttr:()=> 'arrow',isVisible:()=>true,getAbsoluteTransform:()=>({copy(){return this;},invert(){return this;},point:p=>p})};
    const ctx={nodes:new Map([['vector',node]]),records:new Map([['vector',{object:value,order:1}]]),optimistic:new Map(),M,stage:{scaleX:()=>1}};
    vm.createContext(ctx);vm.runInContext(code('graphAt'),ctx);
    assert.equal(ctx.graphAt({x:100,y:50},true),'vector');assert.equal(ctx.graphAt({x:20,y:90},true),null);assert.equal(ctx.graphAt({x:100,y:50}),null);
    const label=M.vectorLabel(value);assert.equal(ctx.graphAt({x:label.x+label.width/2,y:label.y+label.height/2},true),'vector');
});
