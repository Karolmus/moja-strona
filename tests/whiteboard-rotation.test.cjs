const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const M=require('../static/whiteboard-model.js'),G=require('../static/whiteboard-geometry.js'),E=require('../static/whiteboard-eraser.js');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
test('rotated bounds, normalized angles and board limits agree for rectangles and ink',()=>{
    const b=M.bounds({x:200,y:100,width:120,height:80,rotation:90});near(b.x,120);near(b.y,100);near(b.width,80);near(b.height,120);
    const line=M.bounds({x:200,y:100,points:[0,0,100,50],rotation:90});near(line.x,150);near(line.width,50);near(line.height,100);
    assert.equal(M.rotation(-270),90);assert.equal(M.rotation(360),0);assert.equal(M.rotation(721.5),1.5);
    const items=M.fitTransform([{id:'a',before:{x:0,y:0,width:100,height:50},after:{x:0,y:0,width:100,height:50,rotation:90}}]);
    near(M.bounds(items[0].after).x,0);near(M.bounds(items[0].after).y,0);
    assert.doesNotThrow(()=>M.fitTransform([{before:{x:0,y:0,width:5000,height:2},after:{x:0,y:0,width:5000,height:2}}]));
    assert.throws(()=>M.fitTransform([{before:{x:0,y:0,width:M.boardWidth+1,height:2},after:{x:0,y:0,width:M.boardWidth+1,height:2}}]),/nie mieści/);
});
test('eraser coordinates follow rotated images and rotated eraser strokes',()=>{
    const image={x:200,y:100,width:120,height:80,rotation:90},e={x:180,y:110,points:[0,0,40,0],rotation:90,stroke:4};
    const points=E.coordinates(image,e);near(points[0],10);near(points[1],20);near(points[2],50);near(points[3],20);
    assert.equal(E.overlapping(image,[{object:e,order:2}],1).length,1);
});
test('rotation follows the pointer without snapping and preserves fractional angles',()=>{
    const js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(js,/rotateEnabled:true,rotationSnaps:\[\]/);
    assert.equal(M.rotation(43.27),43.27);assert.equal(M.rotation(-.37),359.63);
});
test('right triangle uses a dot inside a true quarter circle, including live nonuniform resizing',()=>{
    for(const [w,h,sx,sy] of [[240,180,1,1],[400,200,2,.5],[24,24,1,1]]){
        const items=G.primitives('right-triangle',w,h,{scaleX:sx,scaleY:sy}),arc=items.find(p=>p.arc),dot=items.find(p=>p.filled),cx=.06*w*sx,cy=.94*h*sy;
        const radius=Math.hypot(arc.points[0]*sx-cx,arc.points[1]*sy-cy);
        for(let i=0;i<arc.points.length;i+=2)near(Math.hypot(arc.points[i]*sx-cx,arc.points[i+1]*sy-cy),radius);
        assert.ok(dot.x*sx>cx&&dot.y*sy<cy);assert.ok(Math.hypot(dot.x*sx-cx,dot.y*sy-cy)<radius);
    }
});
test('graph cards show real distinct curves and logo fades only on a student board entry',()=>{
    const thumbs=['linear','quadratic','sin','cos','tan'].map(G.graphPreview);assert.equal(new Set(thumbs).size,5);
    thumbs.forEach(svg=>{assert.match(svg,/<svg/);assert.doesNotMatch(svg,/NaN|undefined|Infinity/);});
    const js=fs.readFileSync('static/whiteboard.js','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8'),html=fs.readFileSync('tablica.html','utf8');
    assert.match(css,/aspect-ratio:1\.6/);assert.match(css,/board-hologram-fade 2s/);assert.match(css,/pointer-events:none/);
    assert.match(js,/next&&!isTeacher&&!studentLogoShown&&!stopped/);assert.match(html,/id="boardHologram"[^>]+aria-hidden="true"[^>]+hidden/);
    assert.match(js,/rotateEnabled:true/);assert.match(js,/transform:true/);assert.match(js,/context\.rotate\(\(value\.rotation\|\|0\)/);
    assert.match(js,/selectionBox\.moveToTop\(\);transformer\.moveToTop\(\)/);
});
