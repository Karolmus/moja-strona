const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../static/whiteboard-model.js'),G=require('../static/whiteboard-geometry.js'),source=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){const start=source.indexOf(`    function ${name}(`),end=source.slice(start+5).search(/\n    (?:async )?function /);return source.slice(start,end<0?undefined:start+5+end);}
test('one width operation changes selected vector objects only, preserving colors, positions and pending dependencies',()=>{
    const values=[...['pen','line','arrow','rect','ellipse'].map(type=>({type,stroke:2,color:'#dc2626',x:10,y:20})),{type:'diagram',shape:'axes',stroke:2,color:'#202631'},
        ...['text','formula','image','header','calculator','erase'].map(type=>({type,stroke:2}))],actions=[];
    const ctx={boardId:'test',stopped:false,exporting:false,switchingStudent:false,gesture:null,uploads:0,inlineDraft:false,selectionIds:new Set(values.map((_,i)=>String(i))),
        records:new Map(values.map((object,i)=>[String(i),{object,version:i+1}])),optimistic:new Map(),queue:[],clone:structuredClone,id:()=> 'width',toast:assert.fail,commitBatch:action=>{if(action.items.length)actions.push(action);}};
    vm.createContext(ctx);for(const name of ['actionTouches','resizeSelection'])vm.runInContext(code(name),ctx);
    ctx.optimistic.set('0',{...values[0],stroke:4});ctx.queue.push({id:'0',op_id:'previous'});ctx.resizeSelection(8);
    assert.equal(actions.length,1);assert.equal(actions[0].styleProperty,'stroke');assert.equal(actions[0].items.length,6);assert.equal(actions[0].items[0].dependsOn,'previous');
    for(const item of actions[0].items){assert.equal(item.after.stroke,8);assert.equal(item.after.color,item.before.color);assert.equal(item.after.x,item.before.x);}
    for(const bad of [0,21,NaN,'8'])ctx.resizeSelection(bad);assert.equal(actions.length,1);
});
test('vertex handles apply to polygonal figures but never squares, rectangles or circles',()=>{
    for(const shape of ['triangle','right-triangle','diamond','parallelogram','trapezoid','right-trapezoid','angle','plane'])assert.ok(G.vertices(shape).length>=6);
    for(const shape of ['square','rect','circle','ellipse','axes','cylinder','cube'])assert.equal(G.vertices(shape),null);
    const a=G.vertices('triangle');a[0]=99;assert.notEqual(G.vertices('triangle')[0],99);
});
test('reshaping preserves each vertex world position, including rotated figures, and keeps normalized data compact',()=>{
    const value={type:'diagram',shape:'triangle',x:1000,y:500,width:300,height:200,rotation:37,stroke:3},points=[-.1,.1,.9,.95,.15,.8],after=M.reshapeFigure(value,points);
    const world=(v,x,y)=>{const a=v.rotation*Math.PI/180;return [v.x+x*v.width*Math.cos(a)-y*v.height*Math.sin(a),v.y+x*v.width*Math.sin(a)+y*v.height*Math.cos(a)];};
    for(let i=0;i<points.length;i+=2){const a=world(value,points[i],points[i+1]),b=world(after,after.vertices[i],after.vertices[i+1]);assert.ok(Math.hypot(a[0]-b[0],a[1]-b[1])<.02);}
    assert.ok(after.vertices.every(n=>n>=0&&n<=1));assert.equal(after.stroke,3);assert.ok(JSON.stringify(after.vertices).length<100);
    const custom=G.primitives('triangle',after.width,after.height,after)[0];assert.equal(custom.points.length,6);assert.equal(custom.closed,true);
});
test('radius and height are independent, legacy annotations still render and boxes have an optional space diagonal',()=>{
    for(const shape of ['cone','cylinder'])for(const r of [false,true])for(const h of [false,true]){
        const parts=G.primitives(shape,240,240,{showRadius:r,showHeight:h});assert.equal(parts.some(v=>v.text==='r'),r);assert.equal(parts.some(v=>v.text==='h'),h);
    }
    assert.ok(G.primitives('sphere',240,240,{showRadius:true}).some(v=>v.text==='r'));
    assert.ok(!G.primitives('sphere',240,240,{showRadius:true}).some(v=>v.text==='h'));
    assert.ok(G.primitives('cone',240,240,{dimensions:true}).some(v=>v.text==='h'));
    for(const shape of ['cube','cuboid']){assert.equal(G.primitives(shape,240,240).filter(v=>v.diagonal).length,0);assert.equal(G.primitives(shape,240,240,{diagonal:true}).filter(v=>v.diagonal).length,1);}
    assert.equal(M.shape('vector',{x:0,y:0},{x:50,y:80},'#202631',2).type,'arrow');assert.match(G.icon('vector'),/<text/);
});
test('cotangent parses ordinary and LaTeX input, and marks its actual vertical asymptotes',async()=>{
    const {compile,asymptotes}=await import('../tools/math-answers/graph-entry.js');
    for(const input of ['cot(x)','ctg(x)',String.raw`\cot(x)`])assert.ok(Math.abs(compile(input).at(Math.PI/4)-1)<1e-10);
    const poles=asymptotes(compile('ctg(x)'),448,.25*Math.PI);assert.ok(poles.some(x=>Math.abs(x-224)<.001));
    assert.ok(poles.some(x=>Math.abs(x-112)<.001));assert.ok(poles.some(x=>Math.abs(x-336)<.001));
});
test('polynomial presets reopen coefficient lists and sine/cosine axes show pi/4 ticks within the unit range',async()=>{
    const {compile}=await import('../tools/math-answers/graph-entry.js');
    const expression=M.graphExpression('polynomial',['1/2; 0; -2; 3']);assert.equal(compile(expression).at(2),3);const preset=M.graphPreset(expression);
    assert.equal(preset.mode,'polynomial');assert.equal(M.graphExpression(preset.mode,preset.coefficients),expression);
    assert.equal(M.graphDisplayExpression(M.graphExpression('polynomial',['1;0;-2;1'])),'x^3-(2)*x+(1)');
    assert.equal(compile(M.graphDisplayExpression(expression)).at(2),compile(expression).at(2));
    for(const bad of ['1','1; x; 0',Array(12).fill('1').join(';')])assert.throws(()=>M.graphExpression('polynomial',[bad]));
    const axes=G.primitives('axes',448,224,{xStep:.25,yStep:.25,xUnit:'pi'}),labels=axes.filter(v=>v.kind==='text').map(v=>v.text);
    for(const label of ['π/4','-π/4','1','-1'])assert.ok(labels.includes(label),label);
    assert.equal(new Set(['cot','polynomial'].map(G.graphPreview)).size,2);
});
test('extras collect utilities and the student camera input preserves existing compression and board authorization',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),panel=html.slice(html.indexOf('<aside id="extrasPanel"'),html.indexOf('</aside>',html.indexOf('<aside id="extrasPanel"'))),importer=fs.readFileSync('static/whiteboard-import.js','utf8');
    for(const id of ['showSheets','insertCalculator','showLessons','insertPhonePhoto'])assert.ok(panel.includes(`id="${id}"`));
    assert.match(html,/id="phoneImageFile"[^>]*capture="environment"/);assert.doesNotMatch(panel.match(/<button[^>]*id="insertPhonePhoto"[^>]*>/)[0],/data-teacher-tool/);
    assert.match(importer,/phoneImageFile.*addEventListener\('change'/);assert.match(importer,/insertPhonePhoto.*options\.ready\(\)/);
    assert.match(html,/data-tool="laser"[^>]*><img src="static\/icons\/board\/crosshair.svg"/);
});
