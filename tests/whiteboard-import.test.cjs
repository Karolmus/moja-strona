const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {pages,selectionText,pageSize}=require('../static/whiteboard-import.js');
test('imported PDF pages fit the available viewport at 100% without losing their aspect ratio',()=>{
    for(const viewport of [{width:1920,height:700},{width:1366,height:450},{width:360,height:600},{width:3200,height:1700}])for(const page of [{width:595,height:842},{width:842,height:595}]){
        const size=pageSize(page,viewport);assert.ok(size.width<=viewport.width-31.99);assert.ok(size.height<=viewport.height-31.99);
        assert.ok(Math.abs(size.width/size.height-page.width/page.height)<.0001);
        assert.ok(Math.abs(size.width-(viewport.width-32))<.02||Math.abs(size.height-(viewport.height-32))<.02);
    }
});
test('PDF selection accepts individual pages and ranges, deduplicates and keeps document order',()=>{
    assert.deepEqual(pages('5, 1, 3-5, 2',8),[1,2,3,4,5]);assert.deepEqual(pages('2–3',3),[2,3]);
    for(const invalid of ['', '0','2-1','4','1.5','1,','1;2','-1'])assert.throws(()=>pages(invalid,3));
    assert.throws(()=>pages('1-31',500));assert.throws(()=>pages('1-20, 30-50',100));
});
test('graphic PDF selection is serialized as readable ranges without changing the input',()=>{
    const selected=[7,3,2,1,7,10,9],before=selected.slice();assert.equal(selectionText(selected),'1-3, 7, 9-10');assert.deepEqual(selected,before);
    assert.equal(selectionText(new Set([4,1,2])),'1-2, 4');assert.equal(selectionText([]),'');
    assert.deepEqual(pages(selectionText(selected),10),[1,2,3,7,9,10]);
});
test('PDF previews are lazy, bounded and released when the document is closed',()=>{
    const source=fs.readFileSync('static/whiteboard-import.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
    assert.match(source,/new IntersectionObserver/);assert.match(source,/170\/base.width,220\/base.height/);
    assert.match(source,/observer\?\.disconnect\(\)/);assert.match(source,/thumbnailUrls.forEach\(url=>URL.revokeObjectURL\(url\)\)/);
    assert.match(source,/current===session/);assert.match(source,/if\(!doc\|\|running\|\|!valid\(\)\)return/);
    assert.match(html,/id="importPdfThumbnails"/);assert.match(html,/id="importPdfPreviewCanvas"/);assert.match(html,/id="closePdfPreview"/);
});
test('new images are bounded and compressed before upload while a smaller original is retained',async()=>{
    let sizes=[],freed=false,closed=false;
    const canvas={width:0,height:0,getContext:()=>({drawImage(){}}),toBlob(callback,type){sizes.push([this.width,this.height,type]);callback({size:20000,type});}};
    const context={module:{exports:{}},document:{createElement:()=>canvas},createImageBitmap:async()=>({width:8000,height:6000,close(){closed=true;}}),Set,Math,Number,String,Error};
    vm.runInNewContext(fs.readFileSync('static/whiteboard-import.js','utf8'),context);const api=context.module.exports;
    const result=await api.compress({type:'image/png',size:7000000});assert.equal(result.type,'image/webp');assert.ok(closed);
    assert.ok(sizes[0][0]<=4096&&sizes[0][0]*sizes[0][1]<=12000000);assert.equal(canvas.width,1);assert.equal(canvas.height,1);
    const original={type:'image/png',size:1000};assert.equal(await api.compressedCanvas({width:200,height:100},original),original);
    await assert.rejects(()=>api.compress({type:'image/svg+xml',size:500}));await assert.rejects(()=>api.compress({type:'image/png',size:33*1024*1024}));
});
test('document import is lazy, uses the local PDF engine and uploads selected pages sequentially',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),source=fs.readFileSync('static/whiteboard-import.js','utf8'),board=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(html,/id="imageFile"[^>]*application\/pdf/);assert.match(html,/id="importPdfPages"/);
    assert.match(source,/isEvalSupported:false/);assert.match(source,/useWasm:false/);assert.match(source,/for\(const number of selected\)/);
    assert.match(source,/y:value.y\+value.height\+84/);assert.match(source,/previous\?\.destroy\(\)/);
    assert.match(board,/DSWhiteboardImport.compress\(file\)/);assert.match(board,/\['pen','erase','eraser','laser'\]\.includes\(tool\)/);
});
test('dropping an image forwards a snapshot of the drop point while paste and file selection keep their existing placement',async()=>{
    const nodes=new Map(),listeners=new Map(),inserted=[],source=fs.readFileSync('static/whiteboard-import.js','utf8');let ready=true,offset=100;
    const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',addEventListener:(type,fn)=>listeners.set(id+':'+type,fn)});return nodes.get(id);};
    const document={getElementById:node,addEventListener:(type,fn)=>listeners.set('document:'+type,fn),querySelector:()=>null};
    const ctx={module:{exports:{}},document};vm.runInNewContext(source,ctx);
    ctx.module.exports.bind({ready:()=>ready,dropPoint:e=>({x:e.clientX+offset,y:e.clientY+offset}),insert:async(file,at)=>{await new Promise(r=>setImmediate(r));inserted.push({file,at});},toast:assert.fail});
    const file={type:'image/png',name:'test.png'},event={clientX:240,clientY:360,dataTransfer:{files:[file]},preventDefault(){}};
    listeners.get('boardCanvas:drop')(event);offset=900;await new Promise(r=>setImmediate(r));
    assert.equal(inserted.length,1);assert.equal(inserted[0].file,file);assert.deepEqual({...inserted[0].at},{x:340,y:460});
    listeners.get('document:paste')({target:{tagName:'DIV'},clipboardData:{items:[{kind:'file',type:'image/png',getAsFile:()=>file}]},preventDefault(){}});
    await new Promise(r=>setImmediate(r));assert.equal(inserted[1].at,null);
    listeners.get('imageFile:change')({target:{files:[file],value:'test.png'}});await new Promise(r=>setImmediate(r));assert.equal(inserted[2].at,null);
    ready=false;listeners.get('boardCanvas:drop')(event);await new Promise(r=>setImmediate(r));assert.equal(inserted.length,3);
});
test('drop coordinates include the canvas offset, camera position, zoom and CSS display scale',()=>{
    const source=fs.readFileSync('static/whiteboard.js','utf8'),start=source.indexOf('dropPoint:event=>{'),end=source.indexOf('\n            },',start);
    const worldStart=source.indexOf('    function worldPoint('),worldEnd=source.indexOf('\n    function ',worldStart+5);
    const camera={x:-1200,y:-800,scale:1},rect={left:35,top:150,width:1200,height:700};let flushed=0;
    const ctx={stage:{container:()=>({getBoundingClientRect:()=>rect}),width:()=>1200,height:()=>700,x:()=>camera.x,y:()=>camera.y,scaleX:()=>camera.scale,scaleY:()=>camera.scale},
        M:require('../static/whiteboard-model.js'),round:n=>Math.round(n*100)/100,boardTop:0,viewFrame:1,updateView:()=>flushed++};
    vm.createContext(ctx);vm.runInContext(source.slice(worldStart,worldEnd),ctx);vm.runInContext('var dropPoint='+source.slice(start+'dropPoint:'.length,end)+'\n};',ctx);
    for(const scale of [.5,1,2])for(const cssScale of [.75,1,1.5]){
        camera.scale=scale;rect.width=1200*cssScale;rect.height=700*cssScale;
        const point=ctx.dropPoint({clientX:35+360*cssScale,clientY:150+240*cssScale});
        assert.deepEqual({...point},{x:1560/scale,y:1040/scale});
    }
    assert.equal(flushed,9);
});
