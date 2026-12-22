const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8'),start=source.indexOf('    function calculatorKeyboardKey('),end=source.indexOf('\n    function calculatorModes(',start),context={};
vm.createContext(context);vm.runInContext(source.slice(start,end),context);
test('calculator keys accept the number row, decimal comma or point and numpad operations',()=>{
    for(let n=0;n<=9;n++){
        assert.equal(context.calculatorKeyboardKey({key:String(n),code:'Digit'+n}),String(n));
        assert.equal(context.calculatorKeyboardKey({key:String(n),code:'Numpad'+n}),String(n));
        assert.equal(context.calculatorKeyboardKey({key:'Unidentified',code:'Numpad'+n}),String(n));
    }
    for(const [key,expected] of [['+','+'],['-','−'],['*','×'],['/','÷'],[',',','],['.',','],['Enter','='],['=','='],['%','%'],['√','√'],['Backspace','⌫'],['Delete','C'],['Escape','C'],['c','C']])assert.equal(context.calculatorKeyboardKey({key}),expected);
    for(const [code,expected] of [['NumpadAdd','+'],['NumpadSubtract','−'],['NumpadMultiply','×'],['NumpadDivide','÷'],['NumpadDecimal',','],['NumpadComma',','],['NumpadEnter','='],['NumpadEqual','=']])assert.equal(context.calculatorKeyboardKey({key:'Unidentified',code}),expected);
});
test('calculator typing keeps clipboard shortcuts, composition, navigation and NumLock-off navigation intact',()=>{
    for(const flag of ['ctrlKey','metaKey','altKey','isComposing'])assert.equal(context.calculatorKeyboardKey({key:'1',[flag]:true}),null);
    for(const key of ['Tab','ArrowLeft','ArrowRight','Home','End','Shift','NumLock','w','p','constructor','__proto__'])assert.equal(context.calculatorKeyboardKey({key}),null);
    assert.equal(context.calculatorKeyboardKey({key:'ArrowLeft',code:'Numpad4'}),null);
    assert.equal(context.calculatorKeyboardKey({key:'Unidentified',code:'constructor'}),null);
});
function fixture(){
    const ctx={};vm.createContext(ctx);vm.runInContext(fs.readFileSync('static/lib/mathjs/answers.min.js','utf8'),ctx);
    const input={value:'',selectionStart:0,selectionEnd:0,setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}},output={textContent:''};
    Object.assign(ctx,{input,output,widget:{isConnected:true},window:{DeltaSigmaMath:ctx.DeltaSigmaMath},ensureArithmetic:async()=>{},
        edit:expression=>{input.value=expression;output.textContent='';},calculate:()=>{output.textContent=String(ctx.DeltaSigmaMath.evaluate(input.value)).replace('.',',');},key:'calc',calculatorValue:()=>({}),queueCalculator(){}});
    const first=source.indexOf('            const press=async label=>{'),last=source.indexOf("            widget.addEventListener('keydown'",first);
    vm.runInContext(source.slice(first,last)+';globalThis.press=press;',ctx);return ctx;
}
test('keyboard and pointer commands start a new number after a result or continue it with an operator',async()=>{
    const f=fixture();for(const key of ['2','+','5','='])await f.press(key);assert.equal(f.output.textContent,'7');
    await f.press('×');await f.press('3');await f.press('=');assert.equal(f.output.textContent,'21');
    await f.press('4');assert.equal(f.input.value,'4');assert.equal(f.output.textContent,'');
    await f.press(',');await f.press('5');await f.press('=');assert.equal(f.output.textContent,'4,5');
    await f.press('C');assert.equal(f.input.value,'');assert.equal(f.output.textContent,'');
});
test('backspace and insertion respect the caret and selected expression range',async()=>{
    const f=fixture();f.input.value='12345';f.input.setSelectionRange(2,2);await f.press('⌫');assert.equal(f.input.value,'1345');assert.equal(f.input.selectionStart,1);
    f.input.setSelectionRange(1,3);await f.press('⌫');assert.equal(f.input.value,'15');assert.equal(f.input.selectionStart,1);
    f.input.setSelectionRange(1,1);await f.press('+');await f.press('2');assert.equal(f.input.value,'1+25');
    f.input.setSelectionRange(0,4);await f.press('9');assert.equal(f.input.value,'9');
});
test('keyboard percent uses the same contextual percent calculation as the calculator buttons',async()=>{
    const f=fixture();for(const key of ['2','0','0','+','1','0','%'])await f.press(key);assert.equal(f.output.textContent,'220');
});
test('basic input keeps native editing while buttons and the calculator container accept arithmetic keys',()=>{
    let handler;const calls=[],input={focus:()=>calls.push('focus'),select:()=>calls.push('select')},output={textContent:''};let mode='arithmetic';
    const ctx={key:'calc',calculatorValue:()=>({mode}),calculatorKeyboardKey:context.calculatorKeyboardKey,input,output,press:label=>calls.push(label),pressAdvanced:label=>calls.push('advanced:'+label),widget:{addEventListener:(_type,fn)=>{handler=fn;}}};
    vm.createContext(ctx);const first=source.indexOf("            widget.addEventListener('keydown'"),last=source.indexOf("            widget.addEventListener('pointerdown'",first);vm.runInContext(source.slice(first,last),ctx);
    const target={closest:()=>null};input.closest=()=>null;
    const event=override=>({key:'1',target,preventDefault:()=>calls.push('prevent'),stopPropagation(){},...override});
    handler(event({target:input}));assert.deepEqual(calls,[]);
    handler(event());assert.deepEqual(calls,['prevent','1']);calls.length=0;
    output.textContent='7';handler(event({target:input}));assert.deepEqual(calls,['prevent','1']);calls.length=0;
    handler(event({key:'a',ctrlKey:true}));assert.deepEqual(calls,['prevent','focus','select']);calls.length=0;
    mode='binomial';handler(event({key:'Enter'}));assert.deepEqual(calls,['prevent','advanced:=']);
});
