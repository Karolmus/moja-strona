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
    assert.equal(result.points.length,1024);assert.equal(result.pressures.length,512);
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
    assert.match(js,/teacherViewKey='';followTeacher=false/);assert.match(html,/id="followTeacher"[^>]+aria-pressed="false"/);
    assert.match(html,/id="boardLibraryButton"[^>]+aria-label="Wróć do listy tablic"/);assert.match(html,/<span>Moje tablice<\/span>/);
});
test('active streaming is faster, while an untouched session keeps its previous idle cadence',async()=>{
    const timer=clock(),calls=[];
    const session=live.connect({clock:timer,isHidden:()=>false,clientId:'test-client',onFrames(){},onRevision(){},request:async(path,options)=>{calls.push({at:timer.now(),body:JSON.parse(options.body)});return {frames:[],revision:0};}});
    session.open('test-board');await new Promise(resolve=>setImmediate(resolve));
    session.update({pointer:null});await timer.advance(699);assert.equal(calls.length,1);await timer.advance(1);assert.equal(calls.length,2);
    session.update({draft:{id:'active-stroke',complete:false,object:{type:'pen',points:[0,0,5,5]}}});await timer.advance(800);
    const writing=calls.filter(call=>call.body.draft);assert.ok(writing.length>=9&&writing.length<=11);assert.ok(writing.slice(1).every((call,index)=>call.at-writing[index].at>=live.ACTIVE_INTERVAL));
    session.close();assert.equal(timer.size(),0);
});
test('network backoff is not cancelled by continuous pointer input and rate limiting cannot flood retries',async()=>{
    for(const status of [500,429]){
        const timer=clock();let calls=0;
        const session=live.connect({clock:timer,isHidden:()=>false,clientId:'test-client',onFrames(){},onRevision(){},request:async()=>{calls++;throw Object.assign(new Error('offline'),{status});}});
        session.open('test-board');await new Promise(resolve=>setImmediate(resolve));
        for(let i=0;i<40;i++){session.update({pointer:{x:i,y:0,tool:'pen',color:'#202631',drawing:true}});await timer.advance(10);}
        assert.equal(calls,1);await timer.advance(status===429?9600:600);assert.equal(calls,2);session.close();
    }
});
test('a failed request from the previous board cannot throttle the newly opened board',async()=>{
    const timer=clock(),pending=[];
    const session=live.connect({clock:timer,isHidden:()=>false,clientId:'test-client',onFrames(){},onRevision(){},request:path=>new Promise((resolve,reject)=>pending.push({path,resolve,reject}))});
    session.open('old-board');session.open('new-board');pending[0].reject(Object.assign(new Error('old limit'),{status:429}));await new Promise(resolve=>setImmediate(resolve));
    const next=timer.advance(0);await new Promise(resolve=>setImmediate(resolve));assert.match(pending[1].path,/new-board/);
    session.close();pending[1].resolve({frames:[],revision:0});await next;assert.equal(timer.size(),0);
});
test('hover movement uses the writing cadence and returns to idle after movement stops',async()=>{
    const timer=clock(),calls=[];
    const session=live.connect({clock:timer,isHidden:()=>false,clientId:'test-client',onFrames(){},onRevision(){},request:async()=>{calls.push(timer.now());return {frames:[],revision:0};}});
    session.open('test-board');await new Promise(resolve=>setImmediate(resolve));
    for(let i=0;i<40;i++){session.update({pointer:{x:i,y:0,tool:'pen',color:'#202631',drawing:false}});await timer.advance(10);}
    assert.deepEqual(calls,[0,80,160,240,320,400]);await timer.advance(3000);
    assert.ok(calls.slice(-3).every((at,index,array)=>!index||at-array[index-1]===700));session.close();
});
test('receiving a moving pointer keeps polling fast without being reset by stationary heartbeats',async()=>{
    const timer=clock(),calls=[];
    const session=live.connect({clock:timer,isHidden:()=>false,clientId:'test-client',onFrames(){},onRevision(){},request:async()=>{calls.push(timer.now());return {frames:[{client_id:'other-client',pointer:{x:Math.min(calls.length,5),y:0,tool:'pen',color:'#202631',drawing:false}}],revision:0};}});
    session.open('test-board');await new Promise(resolve=>setImmediate(resolve));await timer.advance(2200);
    assert.deepEqual(calls.slice(0,6),[0,80,160,240,320,400]);assert.equal(calls.at(-1)-calls.at(-2),180);session.close();
});
test('live text uses fast updates while typing, returns to idle and is cleared on leaving even during another request',async()=>{
    const timer=clock(),calls=[];
    const session=live.connect({clock:timer,isHidden:()=>false,clientId:'text-client',onFrames(){},onRevision(){},request:async(path,options)=>{calls.push({at:timer.now(),path,body:JSON.parse(options.body),keepalive:options.keepalive});return{frames:[],revision:0};}});
    session.open('text-board');await new Promise(r=>setImmediate(r));
    for(let i=0;i<30;i++){session.update({text:{id:'text',object:{text:'a'.repeat(i+1)}}});await timer.advance(10);}
    assert.ok(calls.length>=4);await timer.advance(3000);assert.equal(calls.at(-1).at-calls.at(-2).at,700);
    session.update({text:null});session.close();await new Promise(r=>setImmediate(r));
    assert.equal(calls.at(-1).body.text,null);assert.equal(calls.at(-1).keepalive,true);assert.match(calls.at(-1).path,/text-board\/live$/);assert.equal(timer.size(),0);
});
test('teacher text is always broadcast without a checkbox or a stored opt-in preference',()=>{
    const source=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.doesNotMatch(source+html+css,/shareLiveText|dsBoardLiveText|live-text-toggle/);
    const start=source.indexOf('    function publishLiveText('),end=source.indexOf('\n    function ',start+5),calls=[];
    const fields={textEditor:{hidden:false},boardText:{value:'Tekst w trakcie pisania'},textSize:{value:'24'}};
    const ctx={isTeacher:true,liveTextId:'draft',editingText:null,textAt:{x:200,y:300},color:'#202631',$:id=>fields[id],live:{update:frame=>calls.push(frame)}};
    const vm=require('node:vm');vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);ctx.publishLiveText();
    assert.equal(calls[0].text.object.text,'Tekst w trakcie pisania');
    fields.textEditor.hidden=true;ctx.publishLiveText();assert.equal(calls.at(-1).text,null);
    fields.textEditor.hidden=false;ctx.isTeacher=false;ctx.publishLiveText();assert.equal(calls.at(-1).text,null);
});
