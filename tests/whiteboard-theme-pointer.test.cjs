const test=require('node:test'),assert=require('node:assert/strict');
const T=require('../static/whiteboard-theme.js'),P=require('../static/whiteboard-pointer.js');
test('dark mode recolors screen ink reversibly without changing model data or rebuilding geometry',()=>{
    let changes=0;const value={type:'pen',color:'#202631',points:[0,0,20,30]},original=structuredClone(value);
    const shape={attrs:{fill:value.color},getAttr(key){return this.attrs[key];},setAttr(key,v){changes++;this.attrs[key]=v;}};
    const group={getAttr(){},getChildren:()=>[shape]};
    T.paint(group,true);assert.equal(shape.attrs.fill,'#edf0f5');assert.deepEqual(value,original);
    T.paint(group,true);assert.equal(changes,1);T.paint(group,false);assert.equal(shape.attrs.fill,value.color);assert.equal(changes,2);
    T.set(shape,'fill','#dc2626',true);assert.equal(shape.attrs.fill,'#ff9191');T.paint(group,false);assert.equal(shape.attrs.fill,'#dc2626');
});
test('custom dark colors stay readable while literal CSS fills and the chosen light palette remain unchanged',()=>{
    assert.equal(T.color('#102030',false),'#102030');assert.equal(T.color('transparent',true),'transparent');
    assert.notEqual(T.color('#111111',true),'#111111');assert.equal(T.color('#ffffff',true),'#ffffff');
    assert.equal(T.preferred({getItem:()=> 'dark'},{matches:false}),true);assert.equal(T.preferred({getItem:()=> 'light'},{matches:true}),false);
    assert.equal(T.preferred({getItem(){throw Error('blocked');}},{matches:true}),true);
});
const event=(type,id,x,timeStamp,kind='pointermove')=>({type:kind,pointerType:type,pointerId:id,clientX:x,clientY:100,timeStamp});
test('pen hover is not replaced by palm touch, compatibility mouse movement or an unrelated leave',()=>{
    let time=0;const pointer=P.create(()=>time);
    assert.equal(pointer.sample(event('pen',4,100,10)).clientX,100);
    time=50;assert.equal(pointer.sample(event('touch',7,700,11,'pointerdown')),null);assert.equal(pointer.sample(event('mouse',1,900,12)),null);
    assert.equal(pointer.owns(event('touch',7,700,11)),false);assert.equal(pointer.owns(event('pen',4,100,10)),true);
    time=700;assert.equal(pointer.sample(event('mouse',1,300,800)).clientX,300);pointer.reset();assert.equal(pointer.owns(event('pen',4,100,10)),true);
});
test('new raw pointer samples cannot be overwritten by older pointermove events or another active pointer',()=>{
    const pointer=P.create(()=>0),active={pointerId:5};
    assert.equal(pointer.sample(event('pen',5,120,20,'pointerrawupdate'),active).clientX,120);
    assert.equal(pointer.sample(event('pen',5,100,15),active),null);assert.equal(pointer.sample(event('pen',9,900,21),active),null);
    const next=event('pen',5,150,30);next.getCoalescedEvents=()=>[event('pen',5,130,25)];assert.equal(pointer.sample(next,active).clientX,150);
    next.timeStamp=32;next.getCoalescedEvents=()=>[event('pen',5,180,35)];assert.equal(pointer.sample(next,active).clientX,180);
});
