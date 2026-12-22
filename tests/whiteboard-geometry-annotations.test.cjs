const test=require('node:test'),assert=require('node:assert/strict');
const G=require('../static/whiteboard-geometry.js');
function segments(items,stroke){
    const result=[];
    for(const item of items){
        let points=item.points;
        if(item.kind==='ellipse'&&!item.filled)points=Array.from({length:361},(_,i)=>[item.x+item.rx*Math.cos(i*Math.PI/180),item.y+item.ry*Math.sin(i*Math.PI/180)]).flat();
        if(!points)continue;
        for(let i=2;i<points.length;i+=2)result.push([points[i-2],points[i-1],points[i],points[i+1],item.dimension?1.5:stroke]);
        if(item.closed)result.push([points.at(-2),points.at(-1),points[0],points[1],stroke]);
    }
    return result;
}
function intersects(box,line){
    const [x1,y1,x2,y2,stroke]=line,pad=stroke/2+.1,left=box.x-pad,right=box.x+box.width+pad,top=box.y-pad,bottom=box.y+box.height+pad;
    const inside=(x,y)=>x>=left&&x<=right&&y>=top&&y<=bottom;
    if(inside(x1,y1)||inside(x2,y2))return true;
    for(const x of [left,right])if(x2!==x1){const t=(x-x1)/(x2-x1),y=y1+t*(y2-y1);if(t>=0&&t<=1&&y>=top&&y<=bottom)return true;}
    for(const y of [top,bottom])if(y2!==y1){const t=(y-y1)/(y2-y1),x=x1+t*(x2-x1);if(t>=0&&t<=1&&x>=left&&x<=right)return true;}
    return false;
}
test('height, radius and plane labels clear all edges, diagonals and circular outlines',()=>{
    let checked=0;
    for(const shape of [...G.heightShapes,'circle','cylinder','cone','sphere'])for(const [w,h] of [[240,180],[80,320],[320,80],[40,40]])for(const stroke of [1,3,8,20]){
        const parts=G.primitives(shape,w,h,{showHeight:true,showRadius:true,diagonal:true,diagonal2:true,stroke}),edges=segments(parts,stroke);
        for(const label of parts.filter(p=>p.annotation)){
            const box={x:label.x,y:label.y,width:label.width,height:label.fontSize};
            assert.ok(!edges.some(edge=>intersects(box,edge)),JSON.stringify({shape,w,h,stroke,label}));checked++;
        }
    }
    assert.ok(checked>200);
});
test('labels also avoid altered vertices and angle rays at several orientations',()=>{
    const examples=[['triangle',{vertices:[.05,.05,.3,.9,.9,.8],showHeight:true}],['trapezoid',{vertices:[.1,.1,.7,.2,.9,.8,.05,.95],showHeight:true,diagonal:true,diagonal2:true}]];
    for(const angle of [1,30,60,90,120,180,270,359])for(const start of [0,90,270])examples.push(['sector',{sectorAngle:angle,sectorStart:start,showAngle:true}]);
    for(const [shape,options] of examples)for(const [w,h] of [[400,400],[180,80]]){
        const parts=G.primitives(shape,w,h,options),edges=segments(parts,2);
        for(const label of parts.filter(p=>p.annotation))assert.ok(!edges.some(edge=>intersects({x:label.x,y:label.y,width:label.width,height:label.fontSize},edge)),JSON.stringify({shape,options,w,h,label}));
    }
});
test('every right-angle marker is a quarter circle with a dot strictly inside it, never an L',()=>{
    const examples=[['right-triangle',{}],['right-trapezoid',{}],...G.heightShapes.map(shape=>[shape,{showHeight:true}]),['cylinder',{showRadius:true,showHeight:true}],['cone',{showRadius:true,showHeight:true}],['sector',{sectorAngle:90,showAngle:true}],['angle',{vertices:[.5,.1,.5,.9,.9,.9]}]];
    for(const [shape,options] of examples){
        const parts=G.primitives(shape,240,240,options),arcs=parts.filter(p=>p.arc&&p.rightAngle);assert.ok(arcs.length,shape);
        for(const arc of arcs){
            const [cx,cy]=arc.markerCenter,r=arc.markerRadius,dot=parts.find(p=>p.filled&&p.markerCenter[0]===cx&&p.markerCenter[1]===cy);
            assert.ok(dot,shape);assert.ok(Math.hypot(dot.x-cx,dot.y-cy)+dot.rx<r,shape);
            for(let i=0;i<arc.points.length;i+=2)assert.ok(Math.abs(Math.hypot(arc.points[i]-cx,arc.points[i+1]-cy)-r)<1e-8,shape);
            const a=[arc.points[0]-cx,arc.points[1]-cy],b=[arc.points.at(-2)-cx,arc.points.at(-1)-cy];assert.ok(Math.abs(a[0]*b[0]+a[1]*b[1])<1e-8,shape);
        }
    }
});
test('an altitude on an already marked right corner does not draw duplicate arcs or dots',()=>{
    const parts=G.primitives('right-triangle',240,180,{showHeight:true});assert.equal(parts.filter(p=>p.rightAngle&&p.arc).length,1);assert.equal(parts.filter(p=>p.filled).length,1);
    const skewed=G.primitives('right-triangle',300,180,{vertices:[0,0,1,.5,.5,1]});assert.equal(skewed.filter(p=>p.filled).length,0);
});
