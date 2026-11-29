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
