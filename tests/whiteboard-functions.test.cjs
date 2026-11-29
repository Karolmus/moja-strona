const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const engine=import('../tools/math-answers/graph-entry.js');
const model=require('../static/whiteboard-model.js');
test('separate graphs can all be named f without sharing definitions',async()=>{
    const {compile}=await engine,graphs=new Map();
    for(let i=0;i<12;i++)graphs.set('graph-'+i,{functionName:'f',expression:`x+${i}`,functionRefs:{}});
    for(const [key,value] of graphs){const definitions=model.graphDefinitions(graphs,key,value);assert.equal(Object.keys(definitions).length,1);assert.equal(compile(value.expression,definitions,'f').at(2),2+Number(key.split('-')[1]));}
});
test('explicit function references keep their source when more graphs reuse its name',async()=>{
    const {compile}=await engine;
    const graphs=new Map([['source',{functionName:'f',expression:'x^2',functionRefs:{}}]]);
    const refs=model.bindFunctionRefs(graphs,'derived',{functionRefs:{}},'-f(x)','g');assert.deepEqual(refs,{f:'source'});
    const derived={functionName:'g',expression:'-f(x)',functionRefs:refs};graphs.set('derived',derived);graphs.set('other',{functionName:'f',expression:'100*x',functionRefs:{}});
    assert.deepEqual(model.bindFunctionRefs(graphs,'derived',derived,'-f(x)+1','g'),refs);
    assert.equal(compile(derived.expression,model.graphDefinitions(graphs,'derived',derived),'g').at(3),-9);
    assert.throws(()=>model.bindFunctionRefs(graphs,'new',{functionRefs:{}},'-f(x)','g'),/Kilka wykresów/);
    graphs.set('source',{...graphs.get('source'),expression:'2*x'});
    assert.equal(compile(derived.expression,model.graphDefinitions(graphs,'derived',derived),'g').at(3),-6);
});
test('graph parsing supports common real functions and Polish numeric input without enabling execution',async()=>{
    const {compile}=await engine;
    for(const [text,x,y] of [['f(x)=x²-4',3,5],['y=1,5x+2',2,5],['x(x-1)',3,6],['abs(x)-2',-5,3],
        ['sqrt(x)',9,3],['cbrt(x)',-8,-2],['log(x,2)',8,3],['ln(x)',Math.E,1],['sin(x)',Math.PI/2,1],['2^x',3,8]]){
        assert.ok(Math.abs(compile(text).at(x)-y)<1e-9,text);
    }
    for(const input of ['import("x")','x=2','a*x','x.constructor','[1,2]','x!','random()','x;2','x'.repeat(201)])assert.throws(()=>compile(input),input);
});
test('curve sampling follows graph units and never connects across domain gaps or poles',async()=>{
    const {compile,curve}=await engine;
    const w=448,h=392,segments=curve(compile('2*x+1'),w,h,2,0.5);
    for(const points of segments)for(let i=0;i<points.length;i+=2){
        const x=(points[i]-w/2)*2/28,y=(h/2-points[i+1])*0.5/28;
        assert.ok(Math.abs(y-(2*x+1))<1e-9);
    }
    for(const expression of ['1/x','1/(x-0.123)']){
        const parts=curve(compile(expression),w,h),pole=w/2+(expression==='1/x'?0:.123*28);
        assert.ok(parts.length>=2);
        for(const points of parts)assert.ok(!(points[0]<pole&&points.at(-2)>pole),expression);
    }
    for(const points of curve(compile('sqrt(x)'),w,h))assert.ok(points[0]>=w/2);
    assert.ok(curve(compile('1000*x'),w,h).length>0);
    assert.ok(curve(compile('tan(x)'),w,h).length>2);
});
test('named graph functions compose algebraically, propagate changes and reject missing or cyclic definitions',async()=>{
    const {compile}=await engine;
    const definitions={f:'x^2-4',g:'-f(x)',h:'g(x-2)+f(2*x)'};
    assert.equal(compile(definitions.g,definitions,'g').at(3),-5);
    assert.equal(compile(definitions.h,definitions,'h').at(3),35);
    assert.equal(compile(definitions.g,{...definitions,f:'2*x+1'},'g').at(3),-7);
    assert.throws(()=>compile('f(x)',{},'g'));
    assert.throws(()=>compile('f(x)',{f:'g(x)',g:'f(x)'},'g'));
    assert.throws(()=>compile('f(x)',{f:'f(x)'},'f'));
    assert.equal(compile('g(x)=-f(x)',{f:'x+1'},'g').at(2),-3);
    const many={f:'x'};
    for(const [before,after] of [['f','g'],['g','h'],['h','i'],['i','j'],['j','k'],['k','l'],['l','m'],['m','n']])many[after]=Array(10).fill(`${before}(x)`).join('+');
    assert.ok(Number.isNaN(compile(many.n,many,'n').at(1)),'The runtime caps repeated nested evaluations.');
});
test('graph editing is requested inline after insertion, and exports wait for plotting',()=>{
    const js=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
    assert.match(js,/if\(value==='diagram:axes'&&isTeacher\)insertGraph\(\)/);
    assert.match(html,/<div id="graphEditor" class="inline-editor graph-editor" hidden/);
    assert.doesNotMatch(html,/<dialog id="graphDialog"/);
    assert.match(html,/id="graphExpression"/);assert.match(html,/id="graphXStep"/);
    assert.match(js,/await Promise\.all\(\[\.\.\.graphRenders\]\)/);
    assert.match(js,/JSON\.stringify\(after\)===JSON\.stringify\(before\)/);
});
test('tangent asymptotes follow affine arguments and referenced functions',async()=>{
    const graph=await engine;
    const plain=graph.asymptotes(graph.compile('tg(x)'),448,Math.PI/4);
    assert.deepEqual(Array.from(plain),[56,168,280,392]);
    const derived=graph.compile('-f(x)',{f:'tan(2*x-1)'},'g');
    assert.deepEqual(Array.from(derived.tangents,p=>Array.from(p)),[[2,-1]]);
    assert.deepEqual(Array.from(graph.asymptotes(graph.compile('x^2'),448,1)),[]);
});
test('cancelled tangent poles are not marked as vertical asymptotes',async()=>{
    const graph=await engine;
    for(const expression of ['1/tan(x)','tan(x)/tan(x)','sin(tan(x))'])assert.deepEqual(Array.from(graph.asymptotes(graph.compile(expression),448,1)),[],expression);
});
