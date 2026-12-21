const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Pointer=require('../static/whiteboard-pointer.js'),History=require('../static/whiteboard-history.js');
const source=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){const start=source.indexOf(`    function ${name}(`),end=source.slice(start+5).search(/\n    (?:async )?function /);return source.slice(start,end<0?undefined:start+5+end);}
test('held undo is immediate, repeats every 200ms and stops without native keyboard repetition',()=>{
    let now=0,id=0,allowed=true;const pending=new Map(),calls=[];
    const repeat=History.repeat(()=>calls.push(now),()=>allowed,{set(fn,delay){pending.set(++id,{fn,at:now+delay});return id;},clear:id=>pending.delete(id)});
    const advance=end=>{while(pending.size){const [id,next]=[...pending].sort((a,b)=>a[1].at-b[1].at)[0];if(next.at>end)break;pending.delete(id);now=next.at;next.fn();}now=end;};
    repeat.start();repeat.start();advance(599);assert.deepEqual(calls,[0,200,400]);repeat.stop();advance(1000);assert.equal(calls.length,3);
    repeat.start();allowed=false;advance(1200);assert.deepEqual(calls,[0,200,400,1000]);assert.equal(pending.size,0);
    assert.match(source,/if\(!event\.repeat\)historyRepeat\.start\(\)/);assert.match(source,/window\.addEventListener\("blur",\(\)=>\{historyRepeat\.stop\(\)/);
});
test('independent history entries can be undone while earlier undos wait for the network, without racing the same object',()=>{
    const entries=['a','b','c'].map(id=>({id,before:null,after:{type:'pen'},version:1})),queue=[],optimistic=new Map(),actions=[];
    const ctx={gesture:null,exporting:false,switchingStudent:false,stopped:false,dirty:()=>Boolean(queue.length),queue,optimistic,undo:entries.slice(),redo:[],records:new Map(entries.map(v=>[v.id,{object:v.after,version:1}])),toast:assert.fail,
        commit(id,after,before,version,mode){actions.push(id);optimistic.set(id,after);queue.push({id,mode});},status(){}};
    vm.createContext(ctx);vm.runInContext(code('historyAction'),ctx);ctx.historyAction(false);ctx.historyAction(false);assert.deepEqual(actions,['c','b']);
    optimistic.set('a',{});ctx.historyAction(false);assert.equal(ctx.undo.length,1);optimistic.delete('a');queue[0].mode='normal';ctx.historyAction(false);assert.equal(ctx.undo.length,1);
    queue[0].mode='undo';ctx.historyAction(false);assert.deepEqual(actions,['c','b','a']);
});
test('a stroke exits at the first boundary, including corners, and never produces an outside point',()=>{
    const rect={left:10,top:20,right:110,bottom:120},from={x:60,y:70};
    for(const to of [{x:-50,y:70},{x:200,y:70},{x:60,y:-40},{x:60,y:200},{x:210,y:220},{x:-90,y:-80}]){
        const result=Pointer.clip(from,to,rect),p=result.point;assert.equal(result.exited,true);assert.ok(p.x>=10&&p.x<=110&&p.y>=20&&p.y<=120);
        assert.ok(p.x===10||p.x===110||p.y===20||p.y===120);
    }
    assert.deepEqual(Pointer.clip(from,{x:80,y:90},rect),{point:{x:80,y:90},exited:false});
    assert.deepEqual(Pointer.clip({x:10,y:20},{x:0,y:0},rect),{point:{x:10,y:20},exited:true});
});
test('coalesced pen events stop at an exit even if their last sample is back inside',()=>{
    const gesture={rect:{left:100,top:200,width:600,height:400},inputBounds:{left:100,top:200,right:700,bottom:600},lastClient:{x:400,y:400}},ctx={gesture,window:{DSWhiteboardPointer:Pointer},
        stage:{width:()=>1200,height:()=>800},worldPoint:p=>p};vm.createContext(ctx);vm.runInContext(code('drawingInput'),ctx);
    const result=ctx.drawingInput({clientX:500,clientY:450,timeStamp:30,getCoalescedEvents:()=>[{clientX:800,clientY:400,timeStamp:20,pressure:.5}]});
    assert.equal(result.exited,true);assert.deepEqual({...result.point},{x:1200,y:400});assert.equal(result.event.getCoalescedEvents().length,1);
    assert.match(source,/lostpointercapture[\s\S]*?finishDrawing\(true\)/);assert.match(source,/drawing\.captureTarget\.releasePointerCapture/);
});
function uploader(){
    let xhr;class XHR{constructor(){xhr=this;this.upload={};this.headers={};}open(method,url){this.method=method;this.url=url;}setRequestHeader(k,v){this.headers[k]=v;}send(body){this.body=body;}abort(){this.onabort();}}
    const ctx={module:{exports:{}},XMLHttpRequest:XHR,URL};vm.runInNewContext(fs.readFileSync('static/whiteboard-upload.js','utf8'),ctx);return {api:ctx.module.exports,xhr:()=>xhr};
}
test('image upload reports real byte progress, uses the selected auth headers and waits for a successful response',async()=>{
    const u=uploader(),progress=[],body={type:'image/webp'},pending=u.api.send('https://api.example.test/api/boards/a/images',{body,credentials:true,headers:{Authorization:'Bearer local'},onProgress:p=>progress.push(p)}),xhr=u.xhr();
    assert.equal(xhr.withCredentials,true);assert.equal(xhr.headers.Authorization,'Bearer local');assert.equal(xhr.body,body);assert.equal(xhr.timeout,60000);
    xhr.upload.onprogress({lengthComputable:true,loaded:25,total:100});xhr.upload.onprogress({lengthComputable:false,loaded:50,total:100});xhr.upload.onload();assert.deepEqual(progress,[0,25,100]);
    xhr.status=200;xhr.responseText='{"image_id":"ok"}';xhr.responseURL=xhr.url;xhr.onload();assert.equal((await pending).image_id,'ok');
});
test('image upload rejects server failures, timeouts, cancellation and redirected responses',async()=>{
    for(const type of ['server','timeout','cancel','redirect']){
        const u=uploader(),pending=u.api.send('https://api.example.test/api/boards/a/images',{body:{}}),xhr=u.xhr();
        if(type==='server'){xhr.status=403;xhr.responseText='{"error":"Brak dostępu"}';xhr.onload();}
        if(type==='timeout')xhr.ontimeout();if(type==='cancel')xhr.abort();
        if(type==='redirect'){xhr.status=200;xhr.responseText='{}';xhr.responseURL='https://other.example.test/';xhr.onload();}
        await assert.rejects(pending,error=>type!=='server'||error.status===403);
    }
});
test('student-link uploads remain restricted to board routes and omit the normal account credentials',async()=>{
    const calls=[],window={DS_API_BASE_URL:'https://api.example.test',DSWhiteboardUpload:{send:(...args)=>{calls.push(args);return {image_id:'ok'};}}};
    vm.runInNewContext(fs.readFileSync('static/whiteboard-access.js','utf8'),{window,location:{hash:'#access='+'x'.repeat(43)},URL,URLSearchParams});
    await window.DSWhiteboardAccess.upload('/api/boards/a/images',{type:'image/webp'},()=>{});
    assert.equal(calls[0][1].headers['X-Board-Access'],'x'.repeat(43));assert.equal(calls[0][1].credentials,undefined);assert.equal(calls[0][1].headers.Authorization,undefined);
    for(const path of ['/api/auth/me','/api/boards/../auth/me','https://other.example.test/api/boards/a/images'])await assert.rejects(window.DSWhiteboardAccess.upload(path,{}));
    assert.equal(calls.length,1);
});
