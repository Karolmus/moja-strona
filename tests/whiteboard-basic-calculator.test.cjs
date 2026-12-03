const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const js=fs.readFileSync('static/whiteboard.js','utf8'),ctx={};
vm.createContext(ctx);vm.runInContext(fs.readFileSync('static/lib/mathjs/answers.min.js','utf8'),ctx);
test('basic calculator has percent and square root, without power or bracket keys',()=>{
    const start=js.indexOf('    function calculatorKeys('),end=js.indexOf('\n',start);
    vm.runInContext(js.slice(start,end),ctx);const keys=ctx.calculatorKeys();
    assert.equal(keys.length,21);for(const key of ['%','√','⌫','±',',','='])assert.ok(keys.includes(key));
    for(const key of ['(',')','x²','^'])assert.equal(keys.includes(key),false);
    const html=fs.readFileSync('tablica.html','utf8'),from=html.indexOf('data-line-style="solid"'),after=html.slice(html.indexOf('</button>',from)+9).trimStart();
    assert.match(after,/^<button[^>]+data-line-style="dashed"/);
});
test('calculator percent follows basic addition, subtraction, multiplication and division conventions',()=>{
    const M=ctx.DeltaSigmaMath;
    for(const [expression,expected] of [['10',.1],['200+10',220],['200-10',180],['200*10',20],['200/10',2000],['1,5+20',1.8],['-10',-.1],['100+0',100]]){
        assert.ok(Math.abs(M.evaluate(M.calculatorUnary(expression,'%'))-expected)<1e-10,expression);
    }
});
test('square root works as a unary operation without requiring a closing bracket',()=>{
    const M=ctx.DeltaSigmaMath;
    for(const [expression,expected] of [['81',9],['2+81',11],['4*81',36],['0',0],['2,25',1.5]])assert.equal(M.evaluate(M.calculatorUnary(expression,'√')),expected);
    for(const expression of ['-1','1/0','Infinity','NaN','constructor(1)','x=2','import(2)'])assert.throws(()=>M.calculatorUnary(expression,'√'));
    assert.throws(()=>M.calculatorUnary('2','^'));
});
test('PDF calculator renders the full width equals key inside its existing bounds',()=>{
    const start=js.indexOf('    function calculatorNode('),end=js.indexOf('\n    function calculatorKeys(',start),nodes=[];
    class Group{add(node){nodes.push(node);}}
    class Item{constructor(attrs){Object.assign(this,attrs);}}
    const context={Konva:{Group,Rect:Item,Text:Item},calculatorKeys:ctx.calculatorKeys};vm.createContext(context);vm.runInContext(js.slice(start,end),context);
    context.calculatorNode({width:248,height:362,expression:'10/100',result:'0,1'});
    const equals=nodes.find(node=>node.text==='=');assert.equal(equals.x,12);assert.equal(equals.width,224);
    assert.equal(nodes.find(node=>node.text==='7').fontFamily,'Arial');assert.equal(nodes.find(node=>node.text==='AC').fontSize,13);
    assert.equal(nodes.find(node=>node.text==='0,1').fontFamily,'Courier New');
    for(const node of nodes.filter(node=>node.height===33))assert.ok(node.y+node.height<=362);
});
test('calculator buttons use distinct accessible labels and consistent licensed vector icons without changing their commands',()=>{
    const start=js.indexOf('    function calculatorKeyAppearance('),end=js.indexOf('\n    function ',start+5);
    vm.runInContext(js.slice(start,end),ctx);
    for(const key of ctx.calculatorKeys()){
        const appearance=ctx.calculatorKeyAppearance(key);assert.ok(appearance.label);
        if(appearance.icon){
            const svg=fs.readFileSync(`static/icons/board/${appearance.icon}.svg`,'utf8');
            assert.match(svg,/license lucide/);assert.match(svg,/viewBox="0 0 24 24"/);assert.doesNotMatch(svg,/<script|onload=|<image/);
        }else assert.equal(appearance.text,key==='C'?'AC':key);
    }
    assert.equal(ctx.calculatorKeyAppearance('⌫').label,'Usuń cyfrę');assert.equal(ctx.calculatorKeyAppearance('√').icon,'radical');
    assert.equal(ctx.calculatorKeyAppearance('=').icon,'equal');assert.equal(ctx.calculatorKeyAppearance('±').icon,'diff');
    const css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.match(css,/\.calculator-input,\.calculator-result,\.calculator-advanced-fields input \{ font-family:"Courier New",Courier,monospace; \}/);
    const keys=css.match(/\.calculator-keys button \{[^}]+\}/)[0];assert.match(keys,/font-family:Arial,Helvetica,sans-serif/);assert.doesNotMatch(keys,/Courier/);
});
