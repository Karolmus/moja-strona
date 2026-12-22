const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../static/whiteboard-calculator-state.js');
const basic={type:'calculator',x:10,y:20,width:248,height:362,expression:'1+2',result:'3'};
test('calculator edits preserve positions and unrelated changes made by a collaborator',()=>{
    const remote={...basic,x:500,rotation:27,result:'9'},local={...basic,expression:'4+5',result:''};
    const next=C.merge(remote,local,['expression','result']);
    assert.equal(next.x,500);assert.equal(next.rotation,27);assert.equal(next.expression,'4+5');assert.equal(next.result,'');assert.equal(remote.result,'9');
});
test('simultaneous advanced parameter edits merge individual fields rather than replacing the form',()=>{
    const remote={...basic,mode:'binomial',params:{n:'6',k:'2'}},local={...basic,mode:'binomial',params:{n:'5',k:'3'},result:'',resultTex:''};
    assert.deepEqual(C.merge(remote,local,['params:k','result','resultTex']).params,{n:'6',k:'3'});
});
test('outdated inputs cannot resurrect a deleted calculator or modify a different mode',()=>{
    assert.equal(C.merge(null,basic,['expression']),null);
    assert.equal(C.merge({...basic,mode:'binomial'},basic,['expression']),null);
    const next=C.merge({...basic,mode:'binomial',params:{n:'5'}},{...basic,mode:'arithmetic',params:{},resultTex:''},['mode','params','resultTex']);
    assert.equal(next.mode,'arithmetic');assert.deepEqual(next.params,{});
});
test('calculator rebases cannot change type or other drawing properties',()=>{
    assert.equal(C.merge(basic,{...basic,type:'pen'},['type']),null);
    assert.equal(C.merge(basic,{...basic,color:'red'},['color']).color,undefined);
});
