const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8'),start=source.indexOf('    function panWithArrow('),end=source.indexOf('\n    function ',start+5);
const {arrows}=require('../static/whiteboard-view.js');
function app(){
    const calls=[],position={x:-1000,y:-800},ctx={boardId:'test-board',viewReady:true,exporting:false,gesture:null,pinch:null,fitReturn:{},
        stopFollowing:()=>calls.push('follow'),setFitLabel:value=>calls.push(['fit',value]),updateView:()=>calls.push('view'),
        arrowPan:{press:key=>calls.push(['press',key])},stage:{x:()=>position.x,y:()=>position.y,position:value=>Object.assign(position,value)}};
    vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);
    return {ctx,calls,position,press:(key,extra={})=>{let prevented=false;const result=ctx.panWithArrow({key,preventDefault(){prevented=true;},...extra});return {result,prevented};}};
}
test('arrow keys start smooth navigation in each direction and exit fit/follow modes without an initial jump',()=>{
    for(const key of ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown']){
        const a=app();assert.deepEqual(a.press(key),{result:true,prevented:true});assert.deepEqual(a.position,{x:-1000,y:-800});assert.equal(a.ctx.fitReturn,null);
        assert.deepEqual(a.calls,['follow',['fit',false],['press',key]]);
    }
});
test('native key repeat does not restart or accelerate the animation',()=>{
    const a=app();for(let i=0;i<10;i++)a.press('ArrowDown',{repeat:i>0});assert.deepEqual(a.calls,['follow',['fit',false],['press','ArrowDown']]);
});
test('modified arrows, active gestures and unavailable boards are left alone',()=>{
    for(const extra of [{ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{defaultPrevented:true}])assert.deepEqual(app().press('ArrowDown',extra),{result:false,prevented:false});
    for(const change of [{boardId:''},{viewReady:false},{exporting:true},{gesture:{}},{pinch:{}}]){
        const a=app();Object.assign(a.ctx,change);assert.equal(a.press('ArrowDown').result,false);assert.deepEqual(a.position,{x:-1000,y:-800});
    }
    assert.equal(app().press('a').result,false);
});
test('navigation runs only after the shared text, calculator, tab and dialog shortcut guards',()=>{
    const handler=source.slice(source.indexOf('document.addEventListener("keydown",event=>{'));
    assert.ok(handler.indexOf('/INPUT|TEXTAREA|SELECT/')<handler.indexOf('if(panWithArrow(event))return;'));
    assert.ok(handler.indexOf(".shared-calculator,.inline-editor,#studentList,#boardTabs")<handler.indexOf('if(panWithArrow(event))return;'));
    assert.match(source,/if\(next\)stage\.container\(\)\.focus\(\{preventScroll:true\}\);\n        await poll\(\)/);
});

function motion(){
    let time=0,id=0,allowed=true;const frames=new Map(),moves=[],position={x:0,y:0};
    const controller=arrows({frame:fn=>{frames.set(++id,fn);return id;},cancel:id=>frames.delete(id),now:()=>time,allowed:()=>allowed,
        move:(x,y)=>{moves.push({x,y,time});position.x+=x;position.y+=y;}});
    return {controller,frames,moves,position,setAllowed:value=>allowed=value,
        advance(ms,hz=60){const end=time+ms;while(time<end){time=Math.min(end,time+1000/hz);const callbacks=[...frames.values()];frames.clear();for(const callback of callbacks)callback(time);}}};
}
test('held navigation moves on every animation frame without waiting for keyboard repetition',()=>{
    const a=motion();a.controller.press('ArrowDown');a.advance(500);
    assert.ok(a.moves.length>=29);assert.ok(a.position.y>300&&a.position.y<400);assert.equal(a.position.x,0);
    for(const move of a.moves)assert.ok(move.y>0&&move.y<15);
    assert.equal(a.frames.size,1);
});
test('a quick tap animates one grid cell and then releases all animation work',()=>{
    const a=motion();a.controller.press('ArrowLeft');a.controller.release('ArrowLeft');assert.equal(a.position.x,0);
    a.advance(50);assert.ok(a.position.x<0&&a.position.x>-28);a.advance(500);
    assert.ok(Math.abs(a.position.x+28)<1e-8);assert.equal(a.frames.size,0);
    const count=a.moves.length;a.advance(1000);assert.equal(a.moves.length,count);
});
test('frame-rate differences and repeated keydown events do not change navigation speed',()=>{
    const distances=[];
    for(const hz of [30,60,120]){
        const a=motion();a.controller.press('ArrowRight');for(let i=0;i<10;i++){a.advance(100,hz);a.controller.press('ArrowRight');}
        a.controller.release('ArrowRight');a.advance(600,hz);distances.push(a.position.x);
    }
    assert.ok(Math.max(...distances)-Math.min(...distances)<30,JSON.stringify(distances));
    for(const distance of distances)assert.ok(distance>700&&distance<780);
});
test('diagonal movement has the same cruising speed and releasing one key keeps the other direction active',()=>{
    const a=motion(),b=motion();a.controller.press('ArrowRight');b.controller.press('ArrowRight');b.controller.press('ArrowDown');
    a.advance(500);b.advance(500);const ax=a.position.x,bx=b.position.x,by=b.position.y;
    a.advance(500);b.advance(500);assert.ok(Math.abs(Math.hypot(b.position.x-bx,b.position.y-by)-(a.position.x-ax))<1);
    assert.ok(Math.abs(b.position.x-b.position.y)<1e-8);b.controller.release('ArrowRight');b.advance(500);
    const x=b.position.x;b.advance(500);assert.ok(b.position.x-x<.1);assert.ok(b.position.y>b.position.x+500);
});
test('blur, board changes and blocked editors stop movement without stale frames or background catch-up',()=>{
    for(const stop of [a=>a.controller.stop(),a=>a.setAllowed(false)]){
        const a=motion();a.controller.press('ArrowDown');a.advance(100);stop(a);const before=a.position.y;a.advance(3000);
        assert.equal(a.position.y,before);assert.equal(a.frames.size,0);
        a.setAllowed(true);a.controller.press('ArrowDown');a.advance(16);assert.ok(a.position.y-before<13);
    }
    assert.match(source,/arrowPan\.release\(event\.key\)/);
    for(const signal of ['blur','pagehide','visibilitychange'])assert.match(source.slice(source.indexOf(`addEventListener(${signal==='blur'||signal==='visibilitychange'?'"':"'"}${signal}`),source.indexOf('    function panWithArrow(')),/arrowPan\.stop\(\)/);
    assert.match(source,/document\.addEventListener\('pointerdown',\(\)=>arrowPan\.stop\(\),\{capture:true\}\)/);
});
