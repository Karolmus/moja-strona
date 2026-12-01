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
