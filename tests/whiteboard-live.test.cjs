const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const feedback=require('../static/whiteboard-feedback.js'),live=require('../static/whiteboard-live.js');
function clock(){
    let now=0,index=0;const tasks=new Map();
    return {now:()=>now,setTimeout(fn,delay){tasks.set(++index,{fn,at:now+delay});return index;},clearTimeout(id){tasks.delete(id);},
        async advance(ms){const end=now+ms;while(true){const entry=[...tasks].filter(([,task])=>task.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!entry)break;now=entry[1].at;tasks.delete(entry[0]);await entry[1].fn();}now=end;},size:()=>tasks.size};
}
test('saved status never flickers for quick requests and remains stable throughout repeated writing',async()=>{
    const timer=clock(),states=[],indicator=feedback.create(state=>states.push(state),timer);
    indicator.update(false,true);
    for(let i=0;i<12;i++){indicator.update(true,true);await timer.advance(60);indicator.update(false,true);await timer.advance(70);}
    assert.deepEqual(states,['saved']);
    indicator.update(true,true);await timer.advance(300);assert.deepEqual(states,['saved','pending']);
    for(let i=0;i<12;i++){indicator.update(false,true);await timer.advance(100);indicator.update(true,true);await timer.advance(100);}
    assert.deepEqual(states,['saved','pending']);
    indicator.update(false,true);await timer.advance(849);assert.equal(states.at(-1),'pending');
    await timer.advance(1);assert.deepEqual(states,['saved','pending','saved']);
    indicator.update(false,false);assert.equal(states.at(-1),'error');
});
test('live previews are bounded and keep endpoints and pressure aligned without changing the saved ink',()=>{
    const value={type:'pen',points:Array.from({length:1800},(_,i)=>i/100),pressures:Array.from({length:900},(_,i)=>i/900)};
    const before=structuredClone(value),result=live.preview(value);
    assert.equal(result.points.length,360);assert.equal(result.pressures.length,180);
    assert.deepEqual(result.points.slice(0,2),value.points.slice(0,2));assert.deepEqual(result.points.slice(-2),value.points.slice(-2));
    assert.equal(result.pressures.at(-1),value.pressures.at(-1));assert.deepEqual(value,before);
});
test('late responses from a previous room are ignored and leaving a board stops live requests',async()=>{
    const timer=clock(),pending=[],frames=[],revisions=[];
    const session=live.connect({clock:timer,isHidden:()=>false,clientId:'test-client',onFrames:value=>frames.push(value),onRevision:value=>revisions.push(value),request:(path,options)=>new Promise(resolve=>pending.push({path,body:JSON.parse(options.body),resolve}))});
    session.open('old-board');session.open('new-board');pending[0].resolve({frames:[{old:true}],revision:9});await new Promise(resolve=>setImmediate(resolve));
    assert.equal(frames.length,0);
    const advance=timer.advance(700);await new Promise(resolve=>setImmediate(resolve));
    assert.match(pending[1].path,/new-board/);assert.ok(pending[1].body.sequence>pending[0].body.sequence);
    session.close();pending[1].resolve({frames:[],revision:1});await advance;
    assert.equal(frames.length,0);assert.equal(revisions.length,0);assert.equal(timer.size(),0);
});
test('redo keys, local pen overlay and student follow controls are wired independently of durable saves',()=>{
    const js=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
    assert.match(js,/event\.key\.toLowerCase\(\)==="y"\)\{event\.preventDefault\(\);historyAction\(true\)/);
    assert.match(html,/id="followTeacher"/);assert.match(js,/setTool\(isTeacher\?'pen':'hand'\)/);
    assert.match(js,/draftId:id\(\)/);assert.match(js,/publishDraft\(drawing,value/);
    assert.match(js,/peerDrafts\.forEach\(draft=>draft\.node\.hide\(\)\)/);
});
