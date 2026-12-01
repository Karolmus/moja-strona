const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const model=require('../static/whiteboard-model.js'),geometry=require('../static/whiteboard-geometry.js'),eraser=require('../static/whiteboard-eraser.js');
test('number line ticks and its origin snap to the background grid',()=>{
    const line=model.numberLineShape({x:13,y:61},{x:405,y:180},'#202631',2,.5);
    assert.equal(line.height,56);assert.equal(line.y+28,56);assert.equal(line.x%28,0);assert.equal(line.width%56,0);
    for(const p of geometry.primitives('number-line',line.width,line.height,line).filter(p=>p.kind==='line'))assert.ok(Math.abs(p.points[0]/28-Math.round(p.points[0]/28))<1e-8);
});
test('pixel erasure masks only earlier intersecting images, preserving later images and original source data',()=>{
    const value={x:100,y:100,width:300,height:200};
    const old={order:2,object:{type:'erase',x:100,y:100,stroke:20,points:[0,0,200,150]}};
    const far={order:8,object:{...old.object,x:2000}};
    const recent={...old,order:7};
    assert.equal(eraser.overlapping(value,[old,far,recent],5).length,1);
    assert.equal(eraser.svg(value,[old],5),'');
    const svg=eraser.svg(value,[recent],5);assert.match(svg,/viewBox="0 0 300 200"/);assert.match(svg,/polyline points="0 0 200 150"/);
    assert.doesNotMatch(svg,/https:|script|foreignObject/);
    const calls=[],context={beginPath(){calls.push('start');},moveTo(...p){calls.push(p);},lineTo(...p){calls.push(p);},stroke(){calls.push('stroke');}};
    eraser.paint(context,value,[recent]);assert.equal(context.globalCompositeOperation,'destination-out');assert.deepEqual(calls[1],[0,0]);assert.deepEqual(calls[2],[200,150]);
});
test('PDF page boundaries do not separate a task heading from its picture',()=>{
    const area={x:0,y:1200,width:840,height:220},bounds={x:0,y:0,width:840,height:2500};
    const pages=model.pdfPages(bounds,[area]);
    assert.ok(pages.length>=2);
    assert.ok(pages[0].y+pages[0].height<=area.y);
    assert.ok(pages[1].y<=area.y&&pages[1].y+pages[1].height>=area.y+area.height);
});
test('tools show a pen cursor, accessible tooltips above panels and the requested compact selection',()=>{
    const js=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.match(html,/id="localBoardCursor"[\s\S]*?static\/icons\/board\/pencil-cursor.svg/);assert.match(js,/addEventListener\('pointermove',trackPointer\)/);assert.match(js,/'board-tool-tooltip'/);
    assert.match(css,/\.board-tool-tooltip[^}]*z-index: 10000/);
    assert.match(html,/Gumka punktowa/);assert.match(html,/Gumka obiektowa/);assert.doesNotMatch(html,/id="insertImage"/);
    assert.match(js,/Geometry\.icon/);assert.doesNotMatch(js,/\['ellipse','Elipsa'/);assert.doesNotMatch(js,/\['diagram:prism','Graniastosłup'/);
    assert.match(html,/Dodaj zajęcia/);assert.match(js,/\$\("newBoard"\)\.addEventListener\("click",\(\)=>newBoardDialog\(\)\)/);
    assert.match(js,/context\.setTransform\(1,0,0,1,0,0\)/);
    assert.match(js,/applyChanges\(result\.changes\)/);
    assert.match(js,/encodeURIComponent\(requested\)\}\/info/);
    assert.match(js,/updateView\(\);imageLayer\.draw\(\);layer\.draw\(\)/);
});
