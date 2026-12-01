const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const laser=require('../static/whiteboard-laser.js');
test('laser frames keep a short bounded tail and do not mutate input samples',()=>{
    const points=Array.from({length:300},(_,i)=>({x:i,y:i*2,t:i*5})),original=structuredClone(points);
    const result=laser.payload(points,'stroke',7,1500);
    assert.equal(result.points.length,laser.limit*2);assert.equal(result.ages.length,laser.limit);assert.equal(result.sequence,7);
    assert.ok(result.ages.every(age=>age>=0&&age<laser.lifetime));assert.deepEqual(points,original);
    assert.deepEqual(result.points.slice(-2),[299,598]);
    assert.deepEqual(laser.payload(points,'stroke',8,3000).points,[]);
});
test('laser segments use continuous quadratic curves and end precisely at the pointer',()=>{
    const a={x:10,y:20},b={x:30,y:40},previous={x:0,y:10};
    assert.equal(laser.segment(null,a,b,false),'M10 20Q10 20 20 30');
    assert.equal(laser.segment(previous,a,b,true),'M5 15Q10 20 20 30L30 40');
    assert.doesNotMatch(laser.segment(previous,a,a,true),/NaN|Infinity/);
});
test('laser maintains a visible head while held, fades after release and publishes within 40 ms',()=>{
    const vm=require('node:vm');let now=0,nextFrame;
    const element={children:[],ownerDocument:{createElementNS:()=>node()},appendChild(child){this.children.push(child);},replaceChildren(){this.children=[];}};
    function node(){return {attrs:{},children:[],setAttribute(key,value){this.attrs[key]=value;},appendChild(child){this.children.push(child);},remove(){element.children=element.children.filter(child=>child!==this);}};}
    const sent=[],ctx={module:{exports:{}},performance:{now:()=>now},crypto:{randomUUID:()=> 'stroke'},requestAnimationFrame:callback=>{nextFrame=callback;return 1;},cancelAnimationFrame(){},setTimeout:()=>1,clearTimeout(){}};
    vm.runInNewContext(fs.readFileSync('static/whiteboard-laser.js','utf8'),ctx);
    const pointer=ctx.module.exports.create({element,view:()=>({x:0,y:0,scale:2}),onChange:value=>sent.push(value)});
    pointer.start({x:10,y:20});now=40;pointer.move({x:30,y:40});assert.equal(sent.at(-1).points.at(-1),40);
    now=2000;nextFrame();assert.equal(element.children.length,1);
    const core=element.children[0].children.find(part=>part.attrs['data-laser-core']);assert.equal(core.attrs.opacity,'1');assert.equal(Number(core.attrs.r),.75);
    pointer.finish();now=3100;nextFrame();assert.equal(element.children.length,0);pointer.clear();assert.equal(element.children.length,0);
});
test('backup is isolated by account and board, uses separate writer locks, and only cleans acknowledged operations',()=>{
    const source=fs.readFileSync('static/whiteboard-backup.js','utf8');
    assert.match(source,/JSON\.stringify\(\[String\(userId\),boardId\]\)/);
    assert.match(source,/ifAvailable:true/);assert.match(source,/previous!==writer\)continue/);
    assert.match(source,/state:'recovered'/);assert.match(source,/durability:'strict'/);
    assert.doesNotMatch(source,/deltaSigmaAuthToken|Authorization|apiFetch/);
    const js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(js,/await \(backupWrites\.get\(action\)\|\|backupAction\(action\)\);if\(stopped\)return/);
    assert.match(js,/await confirmBackup\(action,updated\)/);assert.match(js,/session\?\.reject\(rejected\)/);
});
test('laser has a named shortcut and mobile control without joining durable drawing or export layers',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(html,/data-tool="laser" aria-label="Laser"/);assert.match(js,/k:'laser'/);
    assert.match(js,/if\(tool==='laser'\)\{gesture=\{type:'laser'/);
    assert.match(js,/if\(gesture\?\.type==='laser'\)\{laser.finish\(\);gesture=null;\}/);
    assert.match(html,/<svg id="boardLaser" class="laser-layer" aria-hidden="true"><\/svg>/);
    const source=fs.readFileSync('static/whiteboard-laser.js','utf8');assert.doesNotMatch(source,/commit\(|apiFetch|canvas|indexedDB/);
});
