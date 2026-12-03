const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const js=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8'),G=require('../static/whiteboard-geometry.js');
function code(name){const start=js.indexOf(`    function ${name}(`),end=js.indexOf('\n    function ',start+5);assert.ok(start>=0,name);return js.slice(start,end);}
test('basic colors are directly available and formula sheets precede the calculator inside extras',()=>{
    assert.equal((html.match(/class="quick-color"/g)||[]).length,5);
    assert.deepEqual([...html.matchAll(/class="quick-color"[^>]+aria-label="([^"]+)"/g)].map(match=>match[1]),['Czarny','Niebieski','Czerwony','Zielony','Żółty']);
    const tools=html.slice(html.indexOf('id="drawingTools"'),html.indexOf('<div class="palette"'));
    assert.doesNotMatch(html,/id="toggleExtras"|id="extrasPanel"/);
    assert.ok(tools.indexOf('id="showSheets"')<tools.indexOf('id="insertCalculator"'));
    assert.match(tools,/id="showSheets"[^>]+><img src="static\/icons\/board\/book-marked.svg"/);
    assert.doesNotMatch(tools,/scissors/);
    assert.match(js,/if\(palette.matches\(':popover-open'\)\)palette.hidePopover\(\)/);
});
test('side docking persists locally and leaves the board content untouched',()=>{
    const calls=[],button={dataset:{},firstChild:{},setAttribute(key,value){this[key]=value;}},workspace={dataset:{}};
    const ctx={$:id=>id==='workspace'?workspace:button,stage:{},localStorage:{setItem:(...args)=>calls.push(args)},updateView:()=>calls.push('view')};
    vm.createContext(ctx);vm.runInContext(code('setGeometryDock'),ctx);
    ctx.setGeometryDock(true);assert.equal(workspace.dataset.geometryDock,'side');assert.equal(button['aria-pressed'],'true');assert.match(button.firstChild.src,/panel-top.svg$/);
    assert.deepEqual(calls[0],['dsBoardGeometryDock','side']);ctx.setGeometryDock(false);assert.equal(workspace.dataset.geometryDock,'top');assert.match(button.firstChild.src,/panel-left.svg$/);
    assert.doesNotMatch(ctx.setGeometryDock.toString(),/request\(|commit\(/);
});
test('a vertical panel reserves side space, not its full height above new graphs',()=>{
    const geometry={offsetTop:54,offsetHeight:600,offsetWidth:178,offsetLeft:8,hidden:false},workspace={dataset:{geometryDock:'side'}};
    const ctx={isTeacher:true,geometryDockMedia:{matches:true},document:{querySelector:()=>({offsetTop:6,offsetHeight:40})},$:id=>id==='workspace'?workspace:id==='chemistryToolbar'?{hidden:true}:geometry};
    vm.createContext(ctx);for(const name of ['sideGeometry','workspaceLeft','workspaceTop'])vm.runInContext(code(name),ctx);
    assert.equal(ctx.workspaceTop(),64);assert.equal(ctx.workspaceLeft(),198);
    workspace.dataset.geometryDock='top';assert.equal(ctx.workspaceTop(),672);assert.equal(ctx.workspaceLeft(),0);
    workspace.dataset.geometryDock='side';ctx.geometryDockMedia.matches=false;assert.equal(ctx.workspaceLeft(),0);assert.equal(ctx.workspaceTop(),672);
});
test('all eight graph previews are distinct and never produce invalid SVG coordinates',()=>{
    const kinds=['linear','quadratic','sin','cos','tan','homographic','exponential','logarithmic'],previews=kinds.map(G.graphPreview);
    assert.equal(new Set(previews).size,8);for(const svg of previews){assert.match(svg,/<path d="M/);assert.doesNotMatch(svg,/NaN|Infinity|undefined/);}
    assert.ok((G.graphPreview('homographic').match(/stroke="#245e99"/g)||[]).length>=2);
});
test('new function presets use real plotting, thin axes and separate function names',async()=>{
    const start=js.indexOf('    async function insertFunctionPreset('),end=js.indexOf('\n    async function insertPolynomial',start),{compile}=await import('../tools/math-answers/graph-entry.js');
    for(const [kind,expression,x,y] of [['homographic','1/x',2,.5],['exponential','2^x',3,8],['logarithmic','log(x,2)',8,3]]){
        const values=[],editors=[],ctx={isTeacher:true,boardId:'test',stopped:false,prepareInline:()=>true,generation:1,uploads:0,status(){},
            window:{DSWhiteboardFunctions:{ensure:async()=>{}}},id:()=>kind,graphPosition:()=>({x:280,y:280}),
            commit:(_id,value)=>values.push(value),revealGraph(){},selectPlacement(){},toggleGeometry(){},clone:structuredClone,openGraph:editing=>editors.push(editing),toast:message=>assert.fail(message)};
        vm.createContext(ctx);vm.runInContext(js.slice(start,end),ctx);await ctx.insertFunctionPreset(kind);
        assert.equal(values.length,1);const value=values[0];assert.equal(value.expression,expression);assert.equal(value.stroke,2);assert.equal(value.functionName,'f');assert.equal(value.xUnit,undefined);
        assert.equal(value.xStep,1);assert.equal(value.yStep,1);assert.ok(Math.abs(compile(value.expression).at(x)-y)<1e-10);assert.equal(ctx.uploads,0);
        assert.equal(editors.length,1);
        if(editors.length)assert.equal(editors[0].before.expression,expression);
    }
});
test('calculator display and its export use a numeric monospace font without a redundant title',()=>{
    const body=js.slice(js.indexOf('    function calculatorNode('),js.indexOf('    function ensureArithmetic('));
    assert.doesNotMatch(body,/text:'Kalkulator'|textContent='Kalkulator'/);assert.match(body,/fontFamily:'Courier New'/);
    assert.match(fs.readFileSync('static/whiteboard.css','utf8'),/font-family:"Courier New",Courier,monospace/);
});
test('physicochemical sheets are included in both the picker and its allowed local sources',()=>{
    const file='wzory_fizykochemiczne_EM2023.pdf';assert.ok(html.includes(`data-sheet-source="${file}"`));assert.ok(fs.readFileSync('static/whiteboard-materials.js','utf8').includes(`'${file}'`));
    assert.equal(fs.readFileSync(file).subarray(0,5).toString(),'%PDF-');
});
test('confirming a page number scrolls once without resetting the crop or rendering the document twice',()=>{
    const source=fs.readFileSync('static/whiteboard-materials.js','utf8'),start=source.indexOf('        function changePage('),end=source.indexOf('\n        }',start)+10;
    let rendered=0;const cancelled=[],input={value:'4'},viewport={scrollTop:0},pages=new Map([1,4,24].map(n=>[n,{root:{offsetTop:n*1000}}])),ctx={pageTimer:12,doc:{numPages:24},page:1,sheetPages:pages,
        $:key=>key==='sheetPageNumber'?input:key==='sheetViewport'?viewport:{offsetTop:10},clearTimeout:key=>cancelled.push(key),queuePage:()=>{rendered++;}};
    vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);ctx.changePage();assert.equal(ctx.page,4);assert.equal(rendered,1);
    assert.equal(viewport.scrollTop,4000);ctx.changePage();assert.equal(rendered,1);assert.deepEqual(cancelled,[12,12]);
    input.value='99';ctx.changePage();assert.equal(ctx.page,24);assert.equal(rendered,2);
    input.value='0';ctx.changePage();assert.equal(ctx.page,1);assert.equal(rendered,3);
});
