const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8');
function fixture(){
    const widget={dataset:{parameter:'n'}},events=[],fields={querySelectorAll:()=>inputs},inputs=['n','k'].map(name=>({dataset:{parameter:name},value:'',selectionStart:0,selectionEnd:0,focus(){widget.dataset.parameter=name;},setSelectionRange(a,b){this.selectionStart=a;this.selectionEnd=b;},dispatchEvent(){events.push(name);}}));
    let submits=0;const ctx={widget,fields,Event:class{},advanced:{requestSubmit(){submits++;}}};vm.createContext(ctx);
    const start=source.indexOf('            const pressAdvanced='),end=source.indexOf("            fields.addEventListener('focusin'",start);
    vm.runInContext(source.slice(start,end)+';globalThis.pressAdvanced=pressAdvanced;',ctx);return {ctx,widget,inputs,events,submits:()=>submits};
}
test('advanced keypad writes into the active parameter and switches between fields',()=>{
    const f=fixture();f.ctx.pressAdvanced('5');f.ctx.pressAdvanced('next');f.ctx.pressAdvanced('2');f.ctx.pressAdvanced('=');
    assert.deepEqual(f.inputs.map(input=>input.value),['5','2']);assert.equal(f.submits(),1);assert.deepEqual(f.events,['n','k']);
    f.ctx.pressAdvanced('prev');assert.equal(f.widget.dataset.parameter,'n');f.ctx.pressAdvanced('C');assert.deepEqual(f.inputs.map(input=>input.value),['','']);
});
test('advanced keypad supports fractions, decimal comma, sign changes and caret-aware deletion',()=>{
    const f=fixture();for(const key of ['1','/','2'])f.ctx.pressAdvanced(key);assert.equal(f.inputs[0].value,'1/2');
    f.ctx.pressAdvanced('±');assert.equal(f.inputs[0].value,'-1/2');f.inputs[0].setSelectionRange(1,2);f.ctx.pressAdvanced('⌫');assert.equal(f.inputs[0].value,'-/2');
    f.ctx.pressAdvanced('C');for(const key of ['0',',','5'])f.ctx.pressAdvanced(key);assert.equal(f.inputs[0].value,'0,5');f.ctx.pressAdvanced('√');assert.equal(f.inputs[0].value,'0,5');
});
