const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('formula crops gain a source and page header without scaling the original crop pixels',()=>{
    const text=[],draws=[],context={measureText:value=>({width:value.length*7}),fillRect(){},fillText:(...args)=>text.push(args),beginPath(){},moveTo(){},lineTo(){},stroke(){},drawImage:(...args)=>draws.push(args)};
    const canvas={getContext:()=>context},ctx={window:{},document:{createElement:()=>canvas}};
    vm.runInNewContext(fs.readFileSync('static/whiteboard-materials.js','utf8'),ctx);
    const source={width:2000,height:2800},crop={x:120,y:340,width:600,height:240};
    assert.equal(ctx.window.DSWhiteboardMaterials.sourceCrop(source,crop,'Tablice CKE - matura',7),canvas);
    assert.equal(canvas.width,600);assert.ok(canvas.height>240);assert.match(text.map(row=>row[0]).join(' '),/Tablice CKE - matura .*str\. 7/);
    assert.deepEqual(draws[0].slice(0,5),[source,120,340,600,240]);assert.deepEqual(draws[0].slice(-2),[600,240]);
    assert.equal(draws[0][6],canvas.height-240);
});
test('the source page comes from the cropped page, not the current scroll position',()=>{
    const source=fs.readFileSync('static/whiteboard-materials.js','utf8');
    assert.match(source,/sourceCrop\(selected\.entry\.canvas,selected,title,selected\.entry\.number\)/);
    assert.match(source,/if\(current!==version\)return/);
});
