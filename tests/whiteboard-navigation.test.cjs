const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const M=require('../static/whiteboard-model.js'),G=require('../static/whiteboard-geometry.js');
test('polynomial presets accept fractions and comma decimals without redundant saved metadata',()=>{
    for(const [mode,values,wanted] of [
        ['linear',['-1/2','2,5'],'(-1/2)*x+(2.5)'],
        ['quadratic',['1/3','-4','0'],'(1/3)*x^2+(-4)*x+(0)'],
        ['linear',['0','-2'],'(0)*x+(-2)']]){
        const expression=M.polynomial(mode,values);
        assert.equal(expression,wanted);assert.equal(M.polynomialPreset(expression).mode,mode);
        assert.equal(M.polynomial(mode,M.polynomialPreset(expression).coefficients),expression);
    }
    for(const bad of ['1/0','NaN','Infinity','x','sin(0)','1;2','1/2/3',''])assert.throws(()=>M.polynomial('linear',[bad,'0']));
    assert.throws(()=>M.polynomial('quadratic',['0','1','1']));
    assert.equal(M.polynomialPreset('sin(x)').mode,'custom');
});
test('angle arc is circular and meets both rays even during nonuniform resizing',()=>{
    for(const [w,h,sx,sy] of [[240,240,1,1],[400,80,1,1],[80,400,1,1],[240,240,3,.4],[240,240,.4,3]]){
        const arc=G.primitives('angle',w,h,{scaleX:sx,scaleY:sy}).find(p=>p.arc);
        const center={x:.08*w*sx,y:.88*h*sy},radius=.25*Math.min(w*sx,h*sy);
        for(let i=0;i<arc.points.length;i+=2)assert.ok(Math.abs(Math.hypot(arc.points[i]*sx-center.x,arc.points[i+1]*sy-center.y)-radius)<1e-8);
        const ray=[.59*w*sx,-.8*h*sy],first=[arc.points[0]*sx-center.x,arc.points[1]*sy-center.y];
        assert.ok(Math.abs(ray[0]*first[1]-ray[1]*first[0])<1e-7);
        assert.ok(Math.abs(arc.points.at(-1)*sy-center.y)<1e-8);
    }
});
test('figure icons use sharp actual geometry and new square and right trapezoid roundtrip',()=>{
    for(const kind of ['triangle','right-triangle','square','rect','diamond','parallelogram','trapezoid','right-trapezoid','cube','cuboid']){
        const svg=G.icon(kind);assert.match(svg,/stroke-linejoin="miter"/);assert.doesNotMatch(svg,/<rect[^>]+\brx=|stroke-linejoin="round"|stroke-linecap="round"|NaN|undefined/);
        assert.match(svg,/<(?:polygon|polyline)/);
    }
    const square=M.shape('diagram:square',{x:200,y:200},{x:100,y:250},'#202631',2);
    assert.equal(square.width,square.height);assert.equal(square.shape,'square');
    assert.ok(G.types.includes('right-trapezoid'));
});
test('library polls only while visible and fit view has an explicit return state',()=>{
    const js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(js,/libraryPolling\|\|document\.hidden\|\|stopped\|\|\$\("boardLibrary"\)\.hidden/);
    assert.match(js,/clearInterval\(libraryTimer\);libraryEpoch\+\+/);
    assert.match(js,/if\(!isTeacher&&!requested\)await showLibrary\(\)/);
    assert.match(js,/fitReturn=\{position:\{\.\.\.stage\.position\(\)\},scale:stage\.scaleX\(\)\}/);
    assert.match(js,/stage\.position\(fitReturn\.position\)/);
});
