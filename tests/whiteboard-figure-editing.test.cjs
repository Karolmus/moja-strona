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
    for(const input of ['cot(x)','ctg(x)',String.raw`\cot(x)`,String.raw`\operatorname{ctg}(x)`]){
        const value=compile(input);assert.ok(Math.abs(value.at(Math.PI/4)-1)<1e-10);
        assert.match(value.tex,/\\operatorname\{ctg\}/);assert.doesNotMatch(value.tex,/\\cot\b/);
        assert.ok(Math.abs(compile(value.tex).at(Math.PI/4)-1)<1e-10);
    }
    assert.match(M.graphParameters('cot').tex,/\\operatorname\{ctg\}/);
    assert.equal(M.graphDisplayExpression('cot(x)+cot(2*x)'),'ctg(x)+ctg(2*x)');
    assert.equal(M.graphPreset('ctg(x)').mode,'cot');
    assert.equal(M.graphPreset(M.graphDisplayExpression(M.graphExpression('cot',['2','1','0','3']))).mode,'cot');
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
    const html=fs.readFileSync('tablica.html','utf8'),panel=html.slice(html.indexOf('id="drawingTools"'),html.indexOf('<div class="palette"')),importer=fs.readFileSync('static/whiteboard-import.js','utf8');
    for(const id of ['showSheets','insertCalculator','showLessons','insertPhonePhoto'])assert.ok(panel.includes(`id="${id}"`));
    assert.match(html,/id="phoneImageFile"[^>]*capture="environment"/);assert.doesNotMatch(panel.match(/<button[^>]*id="insertPhonePhoto"[^>]*>/)[0],/data-teacher-tool/);
    assert.match(importer,/phoneImageFile.*addEventListener\('change'/);assert.match(importer,/insertPhonePhoto.*options\.ready\(\)/);
    assert.match(html,/data-tool="laser"[^>]*><img src="static\/icons\/board\/crosshair.svg"/);
});
test('named vectors keep a true math label above the arrow and accept optional numeric coordinates',()=>{
    const vector=M.shape('vector',{x:500,y:500},{x:800,y:500},'#202631',2);assert.equal(vector.vectorName,'v');
    assert.equal(M.shape('arrow',{x:0,y:0},{x:100,y:100},'#202631',2).vectorName,undefined);
    assert.deepEqual(M.vectorDetails(' AB ',['-1,5','2/3']),{vectorName:'AB',vectorCoordinates:['-1.5','2/3']});
    assert.deepEqual(M.vectorDetails('v_1',['','']),{vectorName:'v_1'});
    const label=M.vectorLabel({...vector,...M.vectorDetails('v_1',['-1,5','2/3'])});
    assert.match(label.tex,/\\vec\{v\}_\{1\}/);assert.match(label.tex,/\\frac\{2\}\{3\}/);assert.ok(label.y+label.height<0);
    const bounds=M.bounds(vector);assert.ok(bounds.y<500&&bounds.y+bounds.height>=500);
    for(const points of [[0,0,300,0],[0,0,-300,0],[0,0,0,300],[0,0,0,-300],[0,0,-200,-100]]){
        const layout=M.vectorLabel({...vector,points});assert.ok(Object.values(layout).filter(n=>typeof n==='number').every(Number.isFinite));
    }
    for(const name of ['','<script>','v^{2}','x'.repeat(9),'v_123'])assert.throws(()=>M.vectorDetails(name));
    for(const coords of [['1',''],['','2'],['1/0','2'],['x','2'],['Infinity','2'],['1'.repeat(25),'2']])assert.throws(()=>M.vectorDetails('v',coords));
});
test('a square pyramid has a parallelogram base, a centered apex and exactly three hidden edges',()=>{
    const parts=G.primitives('pyramid',400,300),edges=[];
    for(const part of parts)for(let i=2;i<part.points.length;i+=2)edges.push({a:part.points.slice(i-2,i),b:part.points.slice(i,i+2),dash:part.dash});
    assert.equal(edges.length,8);assert.equal(edges.filter(edge=>edge.dash).length,3);
    const [a,b,c]=[parts[0].points.slice(0,2),parts[0].points.slice(2,4),parts[0].points.slice(4,6)],d=parts[1].points.slice(2,4),apex=parts[2].points.slice(2,4);
    for(let i=0;i<2;i++)assert.ok(Math.abs(a[i]+c[i]-b[i]-d[i])<1e-8);
    assert.equal(a[1],b[1]);assert.equal(c[1],d[1]);assert.ok(Math.abs(apex[0]-(a[0]+c[0])/2)<1e-8);
    assert.equal(edges.filter(edge=>JSON.stringify(edge.a)===JSON.stringify(apex)||JSON.stringify(edge.b)===JSON.stringify(apex)).length,4);
});
test('sector boundaries remain circular at every angle and only show the angle annotation on request',()=>{
    for(const angle of [1,30,60,90,120,180,270,359])for(const [width,height] of [[24,24],[280,280],[360,180]]){
        const parts=G.primitives('sector',width,height,{sectorAngle:angle}),boundary=parts.find(p=>p.sectorBoundary),[cx,cy]=boundary.points;
        const radii=[];for(let i=2;i<boundary.points.length;i+=2){const [x,y]=boundary.points.slice(i,i+2);radii.push(Math.hypot(x-cx,y-cy));assert.ok(x>=-1e-8&&x<=width+1e-8&&y>=-1e-8&&y<=height+1e-8);}
        assert.ok(Math.max(...radii)-Math.min(...radii)<1e-8);assert.equal(boundary.closed,true);assert.ok(!parts.some(p=>p.kind==='text'));
        const marked=G.primitives('sector',width,height,{sectorAngle:angle,showAngle:true});assert.ok(marked.some(p=>p.text===angle+'°'));
    }
    assert.notEqual(G.icon('sector'),G.icon('circle'));
});
test('sectors are drawn from a fixed center and the dragged radius, without recentering when the angle changes',()=>{
    const center={x:1200,y:800};
    for(const end of [{x:1380,y:800},{x:1200,y:1000},{x:1070,y:710}]){
        const value=M.sectorShape(center,end,'#202631',2),radius=Math.hypot(end.x-center.x,end.y-center.y);
        assert.ok(Math.abs(value.width-2*radius)<1e-8);assert.ok(Math.abs(value.x+value.width/2-center.x)<1e-8);assert.ok(Math.abs(value.y+value.height/2-center.y)<1e-8);
        for(const angle of [30,90,180,270]){
            const points=G.primitives('sector',value.width,value.height,{...value,sectorAngle:angle})[0].points;
            assert.ok(Math.abs(value.x+points[0]-center.x)<1e-8);assert.ok(Math.abs(value.y+points[1]-center.y)<1e-8);
            assert.ok(Math.abs(value.x+points[2]-end.x)<1e-8);assert.ok(Math.abs(value.y+points[3]-end.y)<1e-8);
        }
    }
    const edge=M.sectorShape({x:60,y:80},{x:600,y:800},'#202631',2);assert.ok(edge.x>=0&&edge.y>=0);
});
test('sector angle text sits inside the small angle marker near the vertex, not in the middle of the sector',()=>{
    for(const angle of [30,60,90,120,180,270]){
        const parts=G.primitives('sector',400,400,{sectorAngle:angle,showAngle:true}),text=parts.find(p=>p.kind==='text'),arc=parts.find(p=>p.dimension&&p.kind==='line');
        const distance=Math.hypot(text.x+text.width/2-200,text.y+text.fontSize/2-200);
        assert.ok(distance<Math.hypot(arc.points[0]-200,arc.points[1]-200));assert.ok(distance<40);
    }
    assert.match(G.icon('sector'),/4,20/);assert.match(G.icon('sector'),/A5 5/);
});
test('quadrilaterals have two independent vertex-to-vertex diagonals, including custom vertices',()=>{
    for(const shape of ['rect','square','diamond','parallelogram','trapezoid','right-trapezoid','plane']){
        for(const [a,b] of [[false,false],[true,false],[false,true],[true,true]]){
            const parts=G.primitives(shape,240,180,{diagonal:a,diagonal2:b});assert.equal(parts.filter(p=>p.diagonal).length,Number(a)+Number(b));
        }
    }
    const vertices=[.2,.1,.8,.2,.9,.9,.1,.8],parts=G.primitives('trapezoid',200,100,{vertices,diagonal:true,diagonal2:true}).filter(p=>p.diagonal);
    assert.deepEqual(parts[0].points,[40,10,180,90]);assert.deepEqual(parts[1].points,[160,20,20,80]);
    assert.ok(G.primitives('circle',200,200,{showRadius:true}).some(p=>p.text==='r'));
    assert.ok(!G.primitives('circle',200,200).some(p=>p.text==='r'));
});
test('space diagonals start at the upper front-right vertex and mirror with the solid perspective',()=>{
    for(const shape of ['cube','cuboid']){
        assert.deepEqual(G.primitives(shape,100,100,{diagonal:true}).find(p=>p.diagonal).points,[70,32,30,70]);
        assert.deepEqual(G.primitives(shape,100,100,{diagonal:true,perspective:'left'}).find(p=>p.diagonal).points,[30,32,70,70]);
        assert.equal(M.shape('diagram:'+shape,{x:200,y:200},{x:100,y:300},'#202631',2).perspective,'left');
    }
});
test('custom axis names replace only the titles, not ticks or function formulas',()=>{
    for(const options of [{},{xStep:1,yStep:1}]){
        const labels=G.primitives('axes',448,280,{...options,xAxisLabel:'t (s)',yAxisLabel:'v (m/s)'}).filter(p=>p.kind==='text').map(p=>p.text);
        assert.ok(labels.includes('t (s)'));assert.ok(labels.includes('v (m/s)'));assert.ok(!labels.includes('x')&&!labels.includes('y'));assert.ok(labels.includes('0'));
        assert.ok(G.primitives('axes',448,280,{...options,xAxisLabel:'t (s)'}).find(p=>p.text==='t (s)').y<140);
    }
});

test('planar heights are optional, perpendicular to a real base and stay inside their figure bounds',()=>{
    for(const shape of G.heightShapes)for(const [w,h] of [[320,180],[150,400],[40,40]]){
        const parts=G.primitives(shape,w,h,{showHeight:true,diagonal:true}),height=G.altitude(shape,w,h);
        assert.ok(height,shape);const {start,foot,base}=height;
        const dot=(start[0]-foot[0])*(base[2]-base[0])+(start[1]-foot[1])*(base[3]-base[1]);
        assert.ok(Math.abs(dot)<1e-7,shape);assert.ok(Math.hypot(start[0]-foot[0],start[1]-foot[1])>1);
        assert.equal(parts.filter(p=>p.altitude).length,1);assert.ok(parts.some(p=>p.text==='h'));
        assert.ok(!G.primitives(shape,w,h).some(p=>p.altitude||p.text==='h'));
        for(const part of parts.filter(p=>p.dimension))for(const [i,n] of (part.points||[]).entries())assert.ok(Number.isFinite(n)&&n>=-.001&&n<=(i%2?h:w)+.001,shape);
    }
    assert.equal(G.altitude('circle',200,200),null);assert.equal(G.altitude('axes',200,200),null);
});

test('heights recompute for deformed, obtuse and degenerate polygons without storing extra coordinates',()=>{
    const cases=[['triangle',[.05,.05,.3,.9,.9,.8]],['trapezoid',[.1,.1,.7,.2,.9,.8,.05,.95]],['right-triangle',[0,0,1,.5,.5,1]]];
    for(const [shape,vertices] of cases){
        const opts={vertices,showHeight:true},height=G.altitude(shape,300,180,opts),plain=G.altitude(shape,300,180);
        assert.ok(height);assert.notDeepEqual(height,plain);const {start,foot,base}=height;
        assert.ok(Math.abs((start[0]-foot[0])*(base[2]-base[0])+(start[1]-foot[1])*(base[3]-base[1]))<1e-7);
        assert.ok(G.primitives(shape,300,180,opts).flatMap(p=>p.points||[]).every(Number.isFinite));
    }
    const flat={vertices:[.5,.5,.5,.5,.5,.5],showHeight:true};
    assert.equal(G.altitude('triangle',200,200,flat),null);assert.ok(!G.primitives('triangle',200,200,flat).some(p=>p.altitude));
    assert.match(source,/value\.diagonal\|\|value\.diagonal2\|\|value\.showHeight\?diagramNode/);
    assert.match(source,/Geometry\.heightShapes\.includes\(value\.shape\)/);
});
