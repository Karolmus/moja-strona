const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8');
test('screen grid is drawn from world positions at fractional zooms, without rounded repeating CSS tiles',()=>{
    const fn=source.slice(source.indexOf('    function drawGrid(){'),source.indexOf('\n    function updateView(){'));
    let scale=.64,x=-17.4,y=-13.6,lines=[],clears=0,depth=0;const context={setTransform(){},clearRect(){clears++;},scale(){},beginPath(){},rect(){},clip(){},save(){depth++;},restore(){depth--;},moveTo(x,y){lines.push([x,y]);},lineTo(){},stroke(){}};
    const canvas={width:0,height:0,getContext:()=>context},workspace={classList:{contains:()=>false}};
    const ctx=vm.createContext({gridSignature:'',darkTheme:false,stage:{x:()=>x,y:()=>y,scaleX:()=>scale,width:()=>1440,height:()=>900},window:{devicePixelRatio:2},M:{boardWidth:7000},$:id=>id==='boardGrid'?canvas:workspace});
    vm.runInContext(fn,ctx);
    for(scale of [.15,.37,.64,1,1.25,2.1,4]){
        lines=[];ctx.drawGrid();assert.equal(canvas.width,2880);assert.equal(canvas.height,1800);assert.equal(depth,0,'clip does not survive the next pan or zoom');
        const vertical=lines.filter(point=>point[1]===0),horizontal=lines.filter(point=>point[0]===0);
        for(const [coord] of vertical)assert.ok(Math.abs((coord-x)/(28*scale)-Math.round((coord-x)/(28*scale)))<1e-8);
        for(const [,coord] of horizontal)assert.ok(Math.abs((coord-y)/(28*scale)-Math.round((coord-y)/(28*scale)))<1e-8);
        const before=clears;ctx.drawGrid();assert.equal(clears,before,'unchanged ink or object updates do not repaint the grid');
    }
});
