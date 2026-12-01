const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const model=require('../static/whiteboard-model.js');
const geometry=require('../static/whiteboard-geometry.js');

test('graph origins, dimensions and every tick remain on the world grid in all drawing directions',()=>{
    for(const start of [{x:12,y:45},{x:-80,y:-35}])for(const end of [{x:455,y:280},{x:-240,y:410}]){
        const graph=model.graphShape(start,end,'#202631',2,.5,10);
        assert.equal(Math.abs(graph.x%28),0);assert.equal(Math.abs(graph.y%28),0);
        assert.equal(graph.width%56,0);assert.equal(graph.height%56,0);
        const items=geometry.primitives('axes',graph.width,graph.height,graph);
        assert.ok(items.some(item=>item.text==='x'));assert.ok(items.some(item=>item.text==='y'));
        for(const item of items.filter(item=>item.kind==='line')){
            const [x,y,x2,y2]=item.points;
            if(x===x2)assert.ok(Math.abs(x/28-Math.round(x/28))<1e-9);
            if(y===y2)assert.ok(Math.abs(y/28-Math.round(y/28))<1e-9);
        }
    }
    const graph=model.graphShape({x:0,y:0},{x:280,y:280},'#202631',2,.5,10);
    const labels=geometry.primitives('axes',280,280,graph).map(item=>item.text);
    assert.ok(labels.includes('0,5'));assert.ok(labels.includes('10'));
});

test('PDF export follows one vertical strip at 300 dpi and never tiles the writing into horizontal columns',()=>{
    const pages=model.pdfPages({x:-150,y:-200,width:840,height:14000});
    assert.ok(pages.length>8);
    for(const page of pages){
        assert.equal(page.width,880);assert.equal(page.width*page.pixelRatio,2244);
        assert.ok(page.width*page.pixelRatio*page.height*page.pixelRatio<8000000);
    }
    assert.equal(pages[0].x,-170);assert.equal(pages[0].y,-220);
    assert.ok(pages.at(-1).y+pages.at(-1).height>=13820);
    const wide=model.pdfPages({x:0,y:0,width:2800,height:600});
    assert.equal(wide.length,1);assert.equal(wide[0].width,2840);
    assert.throws(()=>model.pdfPages({x:0,y:0,width:0,height:10}));
    assert.throws(()=>model.pdfPages({x:0,y:0,width:Infinity,height:10}));
    assert.throws(()=>model.pdfPages({x:0,y:0,width:100000,height:100000}));
});

test('formula cropping keeps original page pixels, accepts reversed drags and clamps the selection',()=>{
    const display={width:600,height:800},source={width:1500,height:2000};
    assert.deepEqual(model.cropPixels({x:50,y:80},{x:250,y:180},display,source),{x:125,y:200,width:500,height:250});
    assert.deepEqual(model.cropPixels({x:250,y:180},{x:50,y:80},display,source),{x:125,y:200,width:500,height:250});
    assert.deepEqual(model.cropPixels({x:-30,y:-10},{x:900,y:1000},display,source),{x:0,y:0,width:1500,height:2000});
});

test('shared calculator reuses the restricted arithmetic engine instead of eval or server calculations',()=>{
    const ctx=vm.createContext({});vm.runInContext(fs.readFileSync('static/lib/mathjs/answers.min.js','utf8'),ctx);
    for(const [expression,result] of [['(2+3)^2',25],['sqrt(81)/3',3],['1,5+2/4',2]])assert.equal(ctx.DeltaSigmaMath.evaluate(expression),result);
    for(const expression of ['alert(1)','import(2)','a=3','1/0','constructor(1)'])assert.throws(()=>ctx.DeltaSigmaMath.evaluate(expression));
    const js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(js,/calculatorDrafts\.size>0/);assert.match(js,/expected_version/);
    assert.match(js,/setPointerCapture/);assert.match(js,/setTimeout\(flush,220\)/);
    assert.doesNotMatch(js,/\beval\s*\(|new Function\(/);
    assert.match(js,/z:'line',w:'pen',t:'text'/);
    assert.match(js,/event\.target\.isContentEditable/);
});

test('PDF and formula page engines load locally on demand, with a selection tool and student account entry',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),pdf=fs.readFileSync('static/whiteboard-pdf.js','utf8'),materials=fs.readFileSync('static/whiteboard-materials.js','utf8');
    assert.match(html,/id="studentList"/);assert.match(html,/id="axesSettings"/);assert.match(html,/id="participants"/);
    assert.match(html,/id="cutFormula"/);assert.match(html,/id="sheetCanvas"/);
    assert.doesNotMatch(html,/<script src="[^\"]*(pdfjs|jspdf)/);
    assert.match(pdf,/new Uint8Array\(await image\.arrayBuffer\(\)\),'PNG',10,10,190,190\*pages\[i\]\.height\/pages\[i\]\.width/);assert.match(materials,/scale=Math.min\(2\.5/);
    assert.match(materials,/isEvalSupported:false,useWasm:false/);
    assert.match(materials,/cropPixels/);assert.match(materials,/canvas\.toBlob/);
});

test('switching formula sheets releases the loading task and waits for previous worker cleanup',()=>{
    const materials=fs.readFileSync('static/whiteboard-materials.js','utf8');
    assert.match(materials,/cleanup\.then\(\(\)=>previous\?\.destroy\(\)\)/);
    assert.match(materials,/await released;if\(current!==version\)return/);
    assert.doesNotMatch(materials,/(?:old|next|doc)\.destroy\(\)/);
    assert.match(materials,/cleanup=released\.catch\(\(\)=>\{\}\)/);
});
