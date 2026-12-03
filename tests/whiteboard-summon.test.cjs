const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('../static/whiteboard-model.js'),source=fs.readFileSync('static/whiteboard.js','utf8');
function code(name){const start=source.indexOf('    function '+name+'('),rest=source.slice(start),end=rest.slice(5).search(/\n    (?:async )?function /);return rest.slice(0,end<0?undefined:end+5);}
function fixture(overrides={}){
    let position=null,updates=0;
    const ctx={M,isTeacher:false,boardId:'board-001',clientId:'student-client-001',stopped:false,polling:false,topInitialized:true,gesture:null,pinch:null,exporting:false,inlineDraft:false,inlineSaving:false,
        cursor:4,seenSummons:new Set(),pendingSummon:null,fitReturn:{},boardTop:0,workspaceTop:()=>100,
        stage:{scaleX:()=>.5,width:()=>1000,height:()=>800,position:value=>{position=value;}},document:{querySelector:()=>({offsetHeight:44})},
        stopFollowing(){ctx.followTeacher=false;},setFitLabel(){},updateView(){updates++;},followTeacher:true,...overrides};
    vm.createContext(ctx);vm.runInContext(code('receiveSummons')+'\n'+code('applyPendingSummon'),ctx);
    const send=(commands)=>{ctx.frames=commands;vm.runInContext('receiveSummons(frames);',ctx);};
    return {ctx,send,position:()=>position,updates:()=>updates,apply:()=>vm.runInContext('applyPendingSummon();',ctx)};
}
const command=(id='summon-001',revision=0)=>({role:'teacher',summon_age:0,summon:{id,x:2000,y:3000,targets:['student-client-001'],revision}});
test('only the first name appears by a cursor, including compound first names and extra whitespace',()=>{
    for(const [name,expected] of [['Karol Musioł','Karol'],['  Anna-Maria  Kowalska ','Anna-Maria'],['Alicja','Alicja'],['Jan\tNowak','Jan'],[null,'']])assert.equal(M.firstName(name),expected);
    assert.match(code('renderPeerCursors'),/M.firstName\(frame.name\)/);
});
test('a summon moves only targeted students once, preserving their zoom and turning follow off',()=>{
    const f=fixture();f.send([command()]);assert.equal(f.updates(),1);assert.equal(f.ctx.followTeacher,false);
    assert.equal(f.position().x,-500);assert.equal(f.position().y,-1085);assert.equal(f.ctx.stage.scaleX(),.5);
    f.send([command()]);assert.equal(f.updates(),1);assert.equal(f.ctx.pendingSummon,null);
    const wrong=fixture();wrong.send([{...command(),role:'student'},{role:'admin',summon:{...command().summon,targets:['somebody-else']}}]);assert.equal(wrong.updates(),0);
    const teacher=fixture({isTeacher:true});teacher.send([command()]);assert.equal(teacher.updates(),0);
});
test('summons wait for a finished stroke and required content revision, while the newest request wins',()=>{
    const f=fixture({gesture:{type:'draw'}});f.send([command('old',5)]);assert.equal(f.updates(),0);
    f.send([{...command('new',5),summon_age:0},{...command('older',5),summon_age:2000}]);assert.equal(f.ctx.pendingSummon.id,'new');
    f.ctx.gesture=null;f.apply();assert.equal(f.updates(),0);f.ctx.cursor=5;f.apply();assert.equal(f.updates(),1);
    f.send([command('new',5)]);assert.equal(f.updates(),1);
});
test('the teacher summons to the center of the visible work area, regardless of cursor position',()=>{
    const sent=[],ctx={isTeacher:true,boardId:'board-001',stopped:false,exporting:false,lastPointer:null,
        peerFrames:[{role:'student',client_id:'student-client-001'},{role:'admin',client_id:'admin-client-001'}],cursor:7,records:new Map([['ink',{version:9}]]),id:()=> 'summon-001',
        workspaceTop:()=>100,workspaceLeft:()=>80,stage:{height:()=>800,width:()=>1200},document:{querySelector:()=>({offsetHeight:44})},worldPoint:p=>({x:(p.x+5000)/2,y:(p.y+1000)/2}),
        live:{update:value=>sent.push(value),resume(){}}};
    vm.createContext(ctx);vm.runInContext(code('summonStudent')+'\nsummonStudent();',ctx);
    assert.equal(sent.length,1);assert.equal(sent[0].summon.x,2820);assert.equal(sent[0].summon.y,707.5);assert.equal(sent[0].summon.revision,9);
    assert.deepEqual(Array.from(sent[0].summon.targets),['student-client-001']);
});
