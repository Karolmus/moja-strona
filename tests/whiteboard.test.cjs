const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const model = require('../static/whiteboard-model.js');
const root = path.join(__dirname,'..');

test('whiteboard changes converge regardless of delivery order and duplicate responses',()=>{
    const records=new Map();
    assert.equal(model.applyChange(records,{id:'stroke-1',version:2,order:1,object:{x:8}}),true);
    assert.equal(model.applyChange(records,{id:'stroke-1',version:1,object:{x:0}}),false);
    assert.equal(model.applyChange(records,{id:'stroke-1',version:2,object:{x:9}}),false);
    assert.deepEqual(records.get('stroke-1'),{version:2,order:1,object:{x:8}});
    model.applyChange(records,{id:'stroke-1',version:3,order:1,deleted:true});
    assert.equal(records.get('stroke-1').object,null);
    assert.equal(model.applyChange(records,{id:'stroke-1',version:NaN}),false);
});
test('long strokes are bounded without losing their endpoints',()=>{
    const points=Array.from({length:10000},(_,i)=>i);
    const result=model.simplifyPoints(points);
    assert.equal(result.length,2400);
    assert.deepEqual(result.slice(0,2),[0,1]);
    assert.deepEqual(result.slice(-2),[9998,9999]);
    assert.deepEqual(model.simplifyPoints([0,1,2,3]),[0,1,2,3]);
});
test('shape normalization handles drawing in every direction',()=>{
    const value=model.shape('rect',{x:50,y:80},{x:10,y:20},'#202631',2);
    assert.deepEqual(value,{type:'rect',x:10,y:20,width:40,height:60,color:'#202631',stroke:2});
    assert.deepEqual(model.shape('line',{x:50,y:80},{x:10,y:20},'#202631',2).points,[0,0,-40,-60]);
});
test('zoom keeps the point under the pointer stable and clamps extreme scales',()=>{
    for(const requested of [.01,.5,1,3,100]){
        const position={x:80,y:120}, anchor={x:300,y:400};
        const result=model.zoomAround(position,1,requested,anchor);
        assert.ok(result.scale>=.15 && result.scale<=4);
        assert.ok(Math.abs((anchor.x-result.x)/result.scale-(anchor.x-position.x))<1e-8);
        assert.ok(Math.abs((anchor.y-result.y)/result.scale-(anchor.y-position.y))<1e-8);
    }
});
test('board entry uses authentication, student collections and local libraries',()=>{
    const html=fs.readFileSync(path.join(root,'tablica.html'),'utf8');
    const js=fs.readFileSync(path.join(root,'static/whiteboard.js'),'utf8');
    const admin=fs.readFileSync(path.join(root,'admin.html'),'utf8');
    assert.match(admin,/href="tablica.html">Tablica/);
    assert.match(html,/name="robots" content="noindex,nofollow"/);
    assert.match(html,/id="boardApp" hidden/);
    assert.match(js,/\['admin','teacher','student'\]\.includes\(auth\.user\?\.role\)/);
    assert.match(fs.readFileSync(path.join(root,'profil.html'),'utf8'),/href="tablica.html">Moje tablice/);
    assert.match(html,/static\/lib\/konva\/konva.min.js/);
    assert.match(fs.readFileSync(path.join(root,'nav.html'),'utf8'),/href="tablica.html" data-auth-board hidden/);
    assert.match(js,/setInterval\(refreshLibrary,1000\)/);
    assert.match(js,/document\.hidden/);
    assert.match(js,/expected_version:action.expected_version/);
    assert.match(js,/beforeunload/);
    assert.match(js,/document\.createElement\("img"\)/);
    assert.match(html,/id="boardImages"/);
    assert.match(js,/context\.drawImage\(image/);
    assert.doesNotMatch(js,/group\.destroyChildren\(\)/);
    for(const match of html.matchAll(/(?:src|href)="(static\/[^"?]+)(?:\?[^\"]*)?"/g)) assert.ok(fs.existsSync(path.join(root,match[1])),match[1]);
});
