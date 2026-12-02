const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../static/whiteboard-model.js'),G=require('../static/whiteboard-geometry.js');
const square=[{x:0,y:0},{x:30,y:0},{x:30,y:30},{x:0,y:30}];
test('lasso follows actual ink instead of selecting the empty part of its bounding box',()=>{
    const line={type:'line',x:20,y:80,points:[0,0,60,-60],stroke:2};
    assert.equal(M.lassoIntersects(line,square),false);
    assert.equal(M.lassoIntersects({...line,x:5,y:5},square),true);
    assert.equal(M.lassoIntersects({...line,x:5,y:5,rotation:90},square),true);
    assert.equal(M.lassoIntersects({type:'pen',x:10,y:10,points:[0,0,0,0],stroke:3},square),true);
    assert.equal(M.lassoIntersects(line,[]),false);
});
test('concave lassos leave the unoutlined gap unselected and still select images as whole objects',()=>{
    const polygon=[{x:0,y:0},{x:100,y:0},{x:100,y:30},{x:30,y:30},{x:30,y:100},{x:0,y:100}];
    const ink={type:'pen',x:60,y:60,points:[0,0,20,20],stroke:2};
    assert.equal(M.lassoIntersects(ink,polygon),false);
    assert.equal(M.lassoIntersects({...ink,x:10},polygon),true);
    assert.equal(M.lassoIntersects({type:'image',x:50,y:50,width:100,height:100},polygon),false);
    assert.equal(M.lassoIntersects({type:'image',x:5,y:5,width:100,height:100},square),true);
});
test('lasso tests figure edges and transformed coordinates, not only their enclosing rectangles',()=>{
    const value={type:'diagram',shape:'triangle',x:100,y:100,width:100,height:100,stroke:2};
    const corner=square.map(p=>({x:p.x+100,y:p.y+100}));
    assert.equal(M.lassoIntersects(value,corner,G.primitives('triangle',100,100)),false);
    assert.equal(M.lassoIntersects({...value,x:50,y:100},corner,G.primitives('triangle',100,100)),true);
});
test('Shift locks a line to the dominant horizontal or vertical direction in both drawing directions',()=>{
    const start={x:100,y:100};
    for(const [end,expected] of [[{x:150,y:120},{x:150,y:100}],[{x:60,y:90},{x:60,y:100}],[{x:115,y:180},{x:100,y:180}],[{x:90,y:30},{x:100,y:30}]]){
        assert.deepEqual(M.lineEnd(start,end,true),expected);assert.equal(M.lineEnd(start,end,false),end);
    }
});
test('pressing and releasing Shift updates a stationary line preview without scheduling duplicate frames',()=>{
    const source=fs.readFileSync('static/whiteboard.js','utf8'),start=source.indexOf('    function constrainLine('),end=source.indexOf('\n    function ',start+5);
    let frames=0;const ctx={M,gesture:{type:'draw',tool:'line',start:{x:10,y:20},rawLast:{x:100,y:50}},draftFrame:0,renderDraft(){},requestAnimationFrame:()=>++frames};
    vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);ctx.constrainLine({key:'Shift',type:'keydown'});
    assert.deepEqual(ctx.gesture.last,{x:100,y:20});ctx.constrainLine({key:'Shift',type:'keyup'});assert.equal(ctx.gesture.last,ctx.gesture.rawLast);assert.equal(frames,1);
    ctx.gesture.tool='pen';ctx.constrainLine({key:'Shift',type:'keydown'});assert.equal(frames,1);
});
test('several functions keep shared axes compact and may refer to another function on those axes',async()=>{
    const {compile}=await import('../tools/math-answers/graph-entry.js');
    const before={shape:'axes',x:28,y:56,width:448,height:392,expression:'x^2',functionName:'f',functionRefs:{}};
    const graphs=new Map([['axes',before]]),refs=M.bindFunctionRefs(graphs,'axes',{functionRefs:{}},'-f(x)+2','g');
    assert.deepEqual(refs,{f:'axes'});
    const after=M.withGraphFunctions(before,[...M.graphFunctions(before),{functionName:'g',expression:'-f(x)+2',functionRefs:refs}]);graphs.set('axes',after);
    assert.equal(M.nextFunctionName(after),'h');assert.equal(after.functions.length,1);assert.equal(after.x,before.x);
    const definitions=M.graphDefinitions(graphs,'axes',after);
    assert.equal(compile(after.functions[0].expression,definitions,'g').at(3),-7);
    const entries=M.graphFunctions(after);entries[1].expression='2*x';assert.equal(after.functions[0].expression,'-f(x)+2');
    assert.deepEqual(M.withGraphFunctions(after,M.graphFunctions(before)),before);
    const external={functionName:'h',expression:'g(x)',functionRefs:{g:'axes'}};
    assert.equal(compile(external.expression,M.graphDefinitions(graphs,'other',external),'h').at(2),-2);
    const cycle=M.withGraphFunctions(after,[{functionName:'f',expression:'g(x)',functionRefs:{g:'axes'}},...after.functions]);
    assert.throws(()=>M.graphDefinitions(graphs,'axes',cycle),/Cykliczna/);
});
test('sheet choices are real tabs and student work stays beside student link and new-board controls',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(html,/id="sheetSource" class="sheet-tabs" role="tablist"/);
    assert.equal([...html.matchAll(/data-sheet-source=/g)].length,4);assert.doesNotMatch(html,/<select id="sheetSource"/);
    const actions=html.slice(html.indexOf('<div class="board-owner-actions">'),html.indexOf('<div class="board-header-times">'));
    for(const id of ['copyStudentLink','newBoard','showStudentWork'])assert.ok(actions.includes(`id="${id}"`));
    assert.match(html,/<span>Rozmiar narzędzia<\/span>/);assert.match(js,/isTeacher\?'Kalendarz':currentUser.display_name/);
    assert.match(html,/id="addGraphFunction"[^>]*aria-label="Dodaj funkcję"/);
});
