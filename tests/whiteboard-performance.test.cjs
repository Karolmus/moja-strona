const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../static/whiteboard-model.js');
const source=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){let start=source.indexOf('    function '+name+'(');if(start<0)start=source.indexOf('    async function '+name+'(');assert.ok(start>=0,name);const rest=source.slice(start),end=rest.slice(5).search(/\n    (?:async )?function /);return rest.slice(0,end<0?undefined:end+5);}

test('pan and pinch updates share one frame and discard updates belonging to an old board',()=>{
    const callbacks=new Map();let sequence=0,painted=0,lastPosition=null;
    const context={viewFrame:0,generation:1,stopped:false,exporting:false,stage:{y:0},
        requestAnimationFrame(fn){callbacks.set(++sequence,fn);return sequence;},
        updateView(){painted++;lastPosition=context.stage.y;}};
    vm.createContext(context);vm.runInContext(code('requestView'),context);
    for(let i=0;i<20;i++){context.stage.y=i;vm.runInContext('requestView();',context);}
    assert.equal(callbacks.size,1);assert.equal(painted,0);
    callbacks.get(1)();callbacks.clear();assert.equal(painted,1);assert.equal(lastPosition,19);assert.equal(context.viewFrame,0);
    vm.runInContext('requestView();',context);context.generation++;callbacks.get(2)();assert.equal(painted,1);
    context.exporting=true;vm.runInContext('requestView();',context);assert.equal(sequence,2);
    assert.match(code('updateView'),/cancelAnimationFrame\(viewFrame\);viewFrame=0/);
    assert.match(code('startDrawing'),/if\(viewFrame\)updateView\(\)/);
    assert.match(code('moveDrawing'),/requestView\(\)/);assert.match(code('bindMiddlePan'),/requestView\(\)/);
});

test('offscreen original images skip layout while visible originals keep full resolution',()=>{
    const photo={hidden:false,style:{}},node={isVisible:()=>false,rotation:()=>0,scaleX:()=>1,scaleY:()=>1,x:()=>20,y:()=>30};let masks=0;
    const context={photos:new Map([['image',photo]]),nodes:new Map([['image',node]]),optimistic:new Map(),records:new Map([['image',{order:4,object:{type:'image',width:2000,height:1200}}]]),
        stage:{scaleX:()=>2,x:()=>50,y:()=>60},photoMask(){masks++;},refreshPaperSurfaces(){}};
    vm.createContext(context);vm.runInContext(code('updatePhoto')+'\nupdatePhoto("image");',context);
    assert.equal(photo.hidden,true);assert.deepEqual(photo.style,{});assert.equal(masks,0);
    node.isVisible=()=>true;vm.runInContext('updatePhoto("image");',context);
    assert.equal(photo.hidden,false);assert.equal(photo.style.width,'2000px');assert.equal(photo.style.height,'1200px');assert.equal(photo.style.transform,'matrix(2,0,0,2,90,120)');assert.equal(masks,1);
    assert.match(code('initializeCanvas'),/imageLayer\.getCanvas\(\)\.setPixelRatio\(1\)/);
    assert.match(code('initializeCanvas'),/target=item===imageLayer\?1:ratio/);
    assert.match(code('renderPdfRegion'),/maskedMedia/);
});

test('photo contrast updates are batched and do not read image pixels or rebuild the saved ink',()=>{
    const callbacks=[],regions=[],stage={},counts={saved:0,active:0};
    const picture={getAttr:()=> 'image',getAbsoluteTransform:()=>({point:p=>({x:p.x+100,y:p.y+200})})};
    const context={paperRefresh:false,stage,nodes:new Map([['photo',picture]]),optimistic:new Map(),
        records:new Map([['photo',{object:{type:'image',width:200,height:100}}]]),darkTheme:true,
        queueMicrotask:fn=>callbacks.push(fn),Theme:{surfaces:value=>{regions.push(value);return true;}},
        layer:{batchDraw(){counts.saved++;}},inkLayer:{batchDraw(){counts.active++;}}};
    vm.createContext(context);vm.runInContext(code('refreshPaperSurfaces'),context);
    for(let i=0;i<20;i++)vm.runInContext('refreshPaperSurfaces();',context);
    assert.equal(callbacks.length,1);assert.equal(counts.saved,0);callbacks.shift()();
    assert.equal(counts.saved,1);assert.equal(counts.active,1);assert.equal(context.paperRefresh,false);
    assert.equal(regions[0][0].bounds.x,100);assert.equal(regions[0][0].bounds.y,200);assert.equal(regions[0][0].bounds.width,200);
    assert.doesNotMatch(code('refreshPaperSurfaces'),/getImageData|renderObject|shapeNode|imageFor/);
});

test('save acknowledgements reuse geometry regardless of JSON key order or position',()=>{
    const before={type:'pen',x:20,y:30,color:'#202631',stroke:2,smooth:true,points:[0,0,14,7]};
    assert.ok(M.sameDrawing(before,{points:[0,0,14,7],smooth:true,stroke:2,color:'#202631',y:80,x:50,type:'pen'}));
    assert.ok(M.sameDrawing({...before,lineStyle:'solid'},before));
    assert.equal(M.sameDrawing(before,{...before,points:[0,0,14,8]}),false);
    assert.equal(M.sameDrawing(before,{...before,stroke:3}),false);
    assert.equal(M.sameDrawing(before,null),false);
    const graph={type:'diagram',shape:'axes',functionRefs:{f:'abcdefgh'},expression:'f(x)+2'};
    assert.equal(M.sameDrawing(graph,{...graph,functionRefs:{f:'ijklmnop'}}),false);
});

test('stable drawing order never mutates the Konva child list',()=>{
    let mutations=0;
    const layer={},nodes=new Map(),records=new Map();
    for(let i=0;i<1000;i++){nodes.set('n'+i,{getLayer:()=>layer,zIndex(value){if(value===undefined)return i;mutations++;}});records.set('n'+i,{order:i+1});}
    const context={nodes,records,selectionBox:null,vertexHandles:null,transformer:{getLayer:()=>null,moveToTop(){}}};vm.createContext(context);
    vm.runInContext(code('sortNodes')+'\nsortNodes(testLayer);',Object.assign(context,{testLayer:layer}));
    assert.equal(mutations,0);
});

test('empty and duplicate snapshots do not redraw or reorder the board',()=>{
    let applied=0,sorted=0,rendered=0;
    const context={batchRendering:false,imageLayer:{},layer:{},apply(){applied++;return false;},sortNodes(){sorted++;},renderLiveFrames(){rendered++;}};
    vm.createContext(context);vm.runInContext(code('applyChanges')+'\napplyChanges([]);applyChanges([{}]);',context);
    assert.equal(applied,1);assert.equal(sorted,0);assert.equal(rendered,0);assert.equal(context.batchRendering,false);
});

test('a saved remote stroke finishes its preview before the persistent node is rendered',()=>{
    const records=new Map(),value={type:'pen',x:20,y:30,color:'#202631',stroke:2,points:[0,0,100,40]};
    let rendered=0,scheduled=0,destroyed=0,updates=0;
    const preview={motion:{update(target,at,span){assert.equal(target,value);assert.equal(span,80);updates++;}},node:{destroy(){destroyed++;}}};
    const context={M,records,peerDrafts:new Map([['stroke',preview]]),nodes:new Map(),optimistic:new Map(),exporting:false,
        performance:{now:()=>100},peerInkFrame:0,requestAnimationFrame(){scheduled++;return 1;},animatePeerInk(){},
        functionKey:()=>null,refreshFunctions(){},renderObject(){rendered++;},change:{id:'stroke',version:1,order:1,object:value}};
    vm.createContext(context);vm.runInContext(code('apply')+'\napply(change);',context);
    assert.equal(records.get('stroke').object,value);assert.equal(rendered,0);assert.equal(updates,1);assert.equal(scheduled,1);assert.equal(preview.settling,true);
    vm.runInContext(code('finishPeerInk')+'\nfinishPeerInk("stroke",peerDrafts.get("stroke"));',context);
    assert.equal(rendered,1);assert.equal(destroyed,1);assert.equal(context.peerDrafts.size,0);
    assert.match(code('renderLiveFrames'),/if\(draft\.settling\)finishPeerInk\(key,draft\)/);
    assert.match(source,/if\(entry\.settling\)finishPeerInk\(key,entry\)/);
});

test('an unchanged acknowledgement updates metadata without touching canvas attributes',()=>{
    const value={type:'pen',x:10,y:20,stroke:2,color:'#202631',points:[0,0,20,4]},renderedValues=new WeakMap();
    let mutations=0;
    const node={x:()=>10,y:()=>20,rotation:()=>0,scaleX:()=>1,scaleY:()=>1,getLayer:()=>({}),getAttr:()=>({x:10,y:20,width:20,height:4}),
        position(){mutations++;},setAttr(){mutations++;},visible(value){if(value!==true)mutations++;}};
    renderedValues.set(node,value);
    const acknowledged=structuredClone(value),context={M,gesture:null,nodes:new Map([['stroke',node]]),renderedValues,
        records:new Map([['stroke',{object:acknowledged}]]),optimistic:new Map(),exporting:false,stage:{scaleX:()=>1,x:()=>0,y:()=>0,width:()=>1000,height:()=>1000},
        editingSource:()=>false,intersects:()=>true,isMedia:()=>false,batchRendering:false,sortNodes(){},selectionIds:new Set()};
    vm.createContext(context);vm.runInContext(code('renderObject')+'\nrenderObject("stroke");',context);
    assert.equal(mutations,0);assert.equal(renderedValues.get(node),acknowledged);
});

test('pen and remote previews avoid saved-layer hit testing and redraws',()=>{
    assert.match(source,/const hitTesting=tool==='select'\|\|tool==='eraser'/);
    assert.match(source,/draft\.object\.type==='erase'\?layer:inkLayer/);
    assert.match(code('renderSelectionMove'),/move\.parents\.size\?\[inkLayer\]:\[imageLayer,layer\]/);
    assert.match(source,/if\(!eraseObjects\(\)\.length\)/);
    assert.match(source,/M\.sameDrawing\(previous,value\)/);
    assert.match(source,/renderObject\(key,true\)/);
    assert.match(source,/renderedValues=new WeakMap/);
    assert.match(source,/if\(value!=='pen'\)flushInk\(true\)/);
    assert.match(source,/inkFlushTimer=setTimeout\(flushInk,300\)/);
    assert.doesNotMatch(code('beginSelectionMove'),/if\(dirty\(\)\)return/);
    assert.match(code('beginSelectionMove'),/optimistic\.has\(key\)/);
});

test('the remote cursor follows only a painted ink frame and keeps screen alignment at every zoom',()=>{
    const inkLayer={},otherLayer={},entry={pendingTip:{x:27.5,y:42},node:{getLayer:()=>inkLayer}},other={pendingTip:{x:1,y:2},node:{getLayer:()=>otherLayer}};
    let rendered=0;
    const context={exporting:false,stopped:false,inkLayer,peerDrafts:new Map([['stroke',entry],['other',other]]),
        stage:{x:()=>120,y:()=>250,scaleX:()=>2,scaleY:()=>2},renderPeerCursors(){rendered++;}};
    vm.createContext(context);vm.runInContext(code('capturePeerInkPointers'),context);
    assert.equal(entry.paintedTip,undefined);
    vm.runInContext('capturePeerInkPointers();',context);
    assert.equal(entry.paintedTip.x,175);assert.equal(entry.paintedTip.y,334);assert.equal(rendered,1);assert.equal(other.paintedTip,undefined);
    context.stage.scaleX=()=>.5;context.stage.scaleY=()=>.5;vm.runInContext('capturePeerInkPointers();',context);
    assert.equal(entry.paintedTip.x,133.75);assert.equal(entry.paintedTip.y,271);
    context.exporting=true;vm.runInContext('capturePeerInkPointers();',context);assert.equal(rendered,2);
    assert.match(source,/inkLayer\.on\('draw',capturePeerInkPointers\)/);
    assert.match(code('renderPeerCursors'),/onInk\?drawing\.paintedTip/);
});

test('loading many original images coalesces canvas redraws instead of painting synchronously per image',()=>{
    const media=code('loadPhoto');
    assert.match(media,/strokeEnabled\(false\);imageLayer\.batchDraw\(\)/);
    assert.doesNotMatch(media,/imageLayer\.draw\(\)/);
    assert.match(media,/if\(!intersects\(node\.getAttr\('worldBounds'\)/);
    assert.match(source,/await restoreChanges\(result\.changes,currentGeneration\)/);
    assert.match(source,/budget=gesture\?2:5/);
    assert.match(source,/await new Promise\(resolve=>setTimeout\(resolve,0\)\)/);
});

function restoreContext(cancel=false){
    const start=source.indexOf('    async function restoreChanges('),end=source.indexOf('\n    function commit(',start),rendered=[];
    let time=0,y=0,yields=0;
    const changes=Array.from({length:20},(_,i)=>({id:'object-'+i,version:i+1,object:{type:'rect',x:0,y:i===19?0:5000,width:20,height:20}}));
    const context={M,changes,records:new Map(),generation:7,stopped:false,topInitialized:false,boardTop:0,batchRendering:false,restoringGeneration:-1,status(){},gesture:null,imageLayer:{},layer:{},
        stage:{scaleX:()=>1,scaleY:()=>1,x:()=>0,y(value){if(value!==undefined)y=value;return y;},width:()=>1000,height:()=>1000},
        workspaceTop:()=>100,restoreRememberedView:()=>false,updateView(){},intersects:(a,b)=>a.y<=b.y+b.height&&a.y+a.height>=b.y,
        performance:{now:()=>time},renderObject(key){assert.equal(context.records.size,changes.length);rendered.push(key);time+=3;},sortNodes(){},renderLiveFrames(){},
        setTimeout(fn){yields++;if(cancel){context.generation++;context.records.clear();}return setTimeout(fn,0);}};
    vm.createContext(context);
    return {run:()=>vm.runInContext(source.slice(start,end)+'\nrestoreChanges(changes,7);',context),context,rendered,yields:()=>yields};
}

test('initial restore yields between short batches and prioritizes the visible viewport',async()=>{
    const fixture=restoreContext();await fixture.run();
    assert.equal(fixture.rendered[0],'object-19');assert.equal(fixture.rendered.length,20);assert.ok(fixture.yields()>1);
    assert.equal(fixture.context.batchRendering,false);assert.equal(fixture.context.restoringGeneration,-1);
});
test('large-board restore renders the remembered work area first instead of the beginning',async()=>{
    const fixture=restoreContext();fixture.context.restoreRememberedView=()=>{fixture.context.stage.y(-4900);return true;};await fixture.run();
    assert.equal(fixture.rendered[0],'object-0');assert.equal(fixture.context.stage.y(),-4900);assert.equal(fixture.rendered.length,20);
});

test('switching boards cancels pending restore work without modifying the next board',async()=>{
    const fixture=restoreContext(true);await fixture.run();
    assert.equal(fixture.rendered.length,2);assert.equal(fixture.context.records.size,0);assert.equal(fixture.context.batchRendering,false);
});

test('offscreen pictures load only when approached and repeated viewport updates share one request',()=>{
    let y=0,requests=0;
    const node={getAttr:()=>({x:0,y:9000,width:840,height:300})};
    const context={optimistic:new Map(),records:new Map([['picture',{object:{type:'image'}}]]),isMedia:v=>v?.type==='image',requestedMedia:new WeakSet(),
        stage:{scaleX:()=>1,x:()=>0,y:()=>y,width:()=>1000,height:()=>1000},
        intersects:(a,b)=>a.y<=b.y+b.height&&a.y+a.height>=b.y,mediaFor(){requests++;return new Promise(()=>{});}};
    vm.createContext(context);vm.runInContext(code('loadPhoto'),context);context.node=node;
    vm.runInContext('loadPhoto("picture",node);',context);assert.equal(requests,0);
    y=-8500;vm.runInContext('loadPhoto("picture",node);loadPhoto("picture",node);',context);assert.equal(requests,1);
});
