const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const geometry=require('../static/whiteboard-geometry.js'),model=require('../static/whiteboard-model.js');
test('graphs start thin even when the selected pen is thick, then honor an explicitly chosen width',()=>{
    assert.equal(model.graphShape({x:0,y:0},{x:400,y:300},'#202631',12).stroke,2);
    const js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(js,/if\(value\.shape==='axes'\)common=\{\.\.\.common,dash:\[\]\}/);
    assert.match(js,/strokeWidth:value\.stroke\|\|2/);
});
test('annotated solids store dimensions as a small flag and keep the sphere round',()=>{
    for(const shape of ['cylinder','cone','sphere']){
        const value=model.shape(`diagram:${shape}:dimensions`,{x:0,y:0},{x:240,y:180},'#202631',2);
        assert.equal(value.shape,shape);assert.equal(value.dimensions,true);
        if(shape==='sphere')assert.equal(value.width,value.height);
        const primitives=geometry.primitives(shape,240,240,{dimensions:true});
        assert.ok(primitives.some(item=>item.text==='r'));
        if(shape==='sphere')assert.ok(!primitives.some(item=>/h/.test(item.text||'')));
        else assert.ok(primitives.some(item=>item.text==='h'));
        assert.ok(primitives.some(item=>item.dimension&&item.dash));
    }
    assert.ok(geometry.primitives('plane',300,160).some(item=>item.text==='α'));
});
test('trigonometric axes use readable pi labels and ordinary numeric y labels',()=>{
    for(const [value,label] of [[0,'0'],[1,'π'],[-.5,'-π/2'],[.25,'π/4'],[1.5,'3π/2']])assert.equal(geometry.piLabel(value),label);
    const values=geometry.primitives('axes',448,280,{xStep:.25,yStep:.5,xUnit:'pi'});
    assert.ok(values.some(v=>v.text==='π/2'));
    assert.ok(values.some(v=>v.text==='0,5'));
});
test('text and math editors belong to the board, preserve undo guards and never open modal dialogs',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(html,/<div id="textEditor" class="inline-editor/);
    assert.match(html,/<div id="mathEditor" class="inline-editor/);
    assert.doesNotMatch(html,/<dialog id="(?:textDialog|mathDialog)"/);
    assert.doesNotMatch(js,/\$\("(?:textDialog|mathDialog)"\)/);
    assert.match(js,/session!==inlineSession \|\| version!==mathSequence/);
    assert.match(js,/data-cancel-editor/);
    assert.match(js,/calculatorDrafts\.size>0 \|\| graphClickDrafts\.size>0 \|\| inlineDraft/);
});
