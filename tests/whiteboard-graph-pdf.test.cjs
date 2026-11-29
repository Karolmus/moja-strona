const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const M=require('../static/whiteboard-model.js'),engine=import('../tools/math-answers/graph-entry.js');
test('absolute values and bounded LaTeX normalize into safe real graph expressions and produce LaTeX labels',async()=>{
    const graph=await engine;
    for(const [expression,x,expected] of [
        [String.raw`\left|x-2\right|`,-1,3],['||x|-2|',-1,1],['2|x|+|x-1|',-2,7],
        [String.raw`\frac{1}{2}|x+1|-\sqrt{4}`,-3,-1],
        [String.raw`f(x)=\left|\frac{x}{2}-1\right|+\frac{1}{2}`,-2,2.5],
        [String.raw`\sqrt[3]{x}`,-8,-2],[String.raw`\frac{1}{2}x^{2}`,2,2]
    ]){
        const compiled=graph.compile(expression);assert.ok(Math.abs(compiled.at(x)-expected)<1e-9,expression);assert.ok(compiled.tex.length);
        assert.equal(graph.compile(compiled.expression).at(x),compiled.at(x));
    }
    assert.match(graph.compile('|x|').tex,/\\left\|/);
    assert.equal(graph.compile('|f(x)|',{f:'x-3'},'g').at(1),2);
    for(const expression of ['|x','x|','||',String.raw`\frac{x}`,String.raw`\sqrt{x`,String.raw`\href{javascript:alert(1)}{x}`])assert.throws(()=>graph.compile(expression));
});
test('diagram origins snap to the visible background grid at every zoom level',()=>{
    for(const scale of [.15,.64,.8,1,1.25,2,4])for(const shape of ['axes','number-line']){
        const value=M.snapDiagram({type:'diagram',shape,x:317,y:431,width:448,height:392},scale);
        for(const coord of [value.x+224,value.y+196])assert.ok(Math.abs(coord*scale/28-Math.round(coord*scale/28))<1e-8);
        for(const x of [-100,0,6990]){
            const edge=M.snapDiagram({...value,x,y:-100},scale);
            assert.ok(edge.x>=-1e-8&&edge.x+edge.width<=M.boardWidth+1e-8&&edge.y>=-1e-8);
            for(const coord of [edge.x+224,edge.y+196])assert.ok(Math.abs(coord*scale/28-Math.round(coord*scale/28))<1e-8);
        }
    }
    const js=fs.readFileSync('static/whiteboard.js','utf8');assert.match(js,/backgroundSize = '28px 28px'/);
    assert.match(js,/snapped=M.snapDiagram\(\{\.\.\.anchor.before/);assert.match(js,/\['pen','erase','line'\]\.includes\(value.type\)/);
});
test('PDF pages preserve a single coordinate column and complete text blocks',()=>{
    const text=[{x:0,y:2100,width:1600,height:220},{x:20,y:4410,width:700,height:70}];
    const pages=M.pdfPages({x:0,y:0,width:1800,height:8000},text);
    assert.ok(pages.length>1);assert.equal(new Set(pages.map(page=>page.x)).size,1);
    for(const area of text)assert.ok(pages.some(page=>page.y<=area.y&&page.y+page.height>=area.y+area.height));
    for(let i=1;i<pages.length;i++)assert.equal(pages[i].y,pages[i-1].y+pages[i-1].height);
});
test('PDF names identify the student, local lesson date and topic without unsafe path characters',()=>{
    assert.equal(M.pdfFilename('Łucja Żółć','2026-11-29T23:30:00Z','Wartość bezwzględna'), 'lucja_zolc_2026-11-30_wartosc_bezwzgledna.pdf');
    assert.equal(M.pdfFilename('Jan / Kowalski','2026-11-29T10:00:00Z','../../Funkcja: liniowa?'),'jan_kowalski_2026-11-29_funkcja_liniowa.pdf');
});
