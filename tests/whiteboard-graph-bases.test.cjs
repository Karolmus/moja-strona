const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../static/whiteboard-model.js'),js=fs.readFileSync('static/whiteboard.js','utf8');
test('exponential and logarithmic presets accept positive fractional and decimal bases and reopen without extra metadata',async()=>{
    const {compile}=await import('../tools/math-answers/graph-entry.js');
    for(const mode of ['exponential','logarithmic'])for(const [input,base] of [['2',2],['3',3],['1/2',.5],['0,25',.25],['1/-2',-.5],['-1/-2',.5],['+4',4]]){
        if(base<=0){assert.throws(()=>M.graphExpression(mode,[input]));continue;}
        const expression=M.graphExpression(mode,[input]),preset=M.graphPreset(expression),compiled=compile(expression);
        assert.equal(preset.mode,mode);assert.equal(M.graphExpression(mode,preset.coefficients),expression);
        assert.ok(Math.abs(compiled.at(mode==='exponential'?3:base**3)-(mode==='exponential'?base**3:3))<1e-10);
        if(mode==='logarithmic'){assert.ok(Number.isNaN(compiled.at(0)));assert.ok(Number.isNaN(compiled.at(-2)));assert.match(compiled.tex,/\\log_\{/);}
        else assert.match(compiled.tex,/\^\{/);
    }
    assert.equal(M.graphPreset('2^x').mode,'exponential');assert.equal(M.graphPreset('log(x,2)').mode,'logarithmic');
    for(const expression of ['1/2^x','sin(x)','e^x','log(x)','log(x,a)','2^(x+1)','(2)*x+(1)']){
        assert.equal(M.graphPreset(expression).mode,expression==='(2)*x+(1)'?'linear':'custom');
    }
    assert.equal(M.graphPreset(M.polynomial('quadratic',['1','2','3'])).mode,'quadratic');
});
test('both base modes reject zero, one, negative, nonfinite and executable input',()=>{
    for(const mode of ['exponential','logarithmic'])for(const base of ['0','1','2/2','0/2','-2','-1/2','1/0','Infinity','NaN','x','sqrt(2)','2;alert(1)','2^3','','1e999']){
        assert.throws(()=>M.graphExpression(mode,[base]),base);
    }
});
test('base editor hides unused coefficients and preserves the formula when changing to custom mode',async()=>{
    const elements=new Map(),$=id=>{
        if(!elements.has(id))elements.set(id,{value:'',dataset:{},setAttribute(key,value){this[key]=value;},replaceChildren(){this.innerHTML='';}});
        return elements.get(id);
    };
    const renders=[],context={$,M,window:{DSWhiteboardMath:{render:async tex=>{renders.push(tex);return {svg:tex};}}},previewGraph(){},positionInlineEditors(){}};
    vm.createContext(context);const start=js.indexOf('    function graphModeChanged('),end=js.indexOf('\n    function previewGraph(',start);vm.runInContext(js.slice(start,end),context);
    for(const mode of ['exponential','logarithmic']){
        $('graphMode').value=mode;$('graphA').value='1/2';context.graphModeChanged();await Promise.resolve();
        assert.equal($('graphA').required,true);assert.equal($('graphB').required,false);assert.equal($('graphC').required,false);
        assert.equal($('graphA')['aria-label'],'Podstawa a');assert.equal($('graphBLabel').hidden,true);assert.equal($('graphCLabel').hidden,true);assert.equal($('graphAbsolute').hidden,true);
        assert.equal(renders.at(-1),mode==='exponential'?'a^{x}':'\\log_{a}(x)');
        $('graphMode').value='custom';context.graphModeChanged(true);
        assert.equal($('graphExpression').value,M.graphExpression(mode,['1/2']));assert.equal($('graphCoefficients').hidden,true);assert.equal($('graphAbsolute').hidden,false);
    }
    $('graphMode').value='quadratic';context.graphModeChanged();assert.equal($('graphBLabel').hidden,false);assert.equal($('graphCLabel').hidden,false);assert.equal($('graphB').required,true);assert.equal($('graphC').required,true);
});
