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
    assert.equal(T.preferred({getItem(){throw Error('blocked');}},{matches:true}),false);
    assert.equal(T.preferred({getItem:()=>null},{matches:true}),false);
    assert.equal(T.preferred({getItem:()=>null},{matches:false}),false);
});
const paper=(x,y,width,height)=>({bounds:{x,y,width,height},points:[{x,y},{x:x+width,y},{x:x+width,y:y+height},{x,y:y+height}]});
function inkShape(x=110,y=110,width=40,height=20){
    let scene,measurements=0;
    const shape={attrs:{fill:'#202631',width,height,data:'path'},x,y,
        getAttr(key){return this.attrs[key];},setAttr(key,value){this.attrs[key]=value;},getStage:()=>({}),
        getAbsoluteTransform(){const x=this.x,y=this.y;return{getMatrix:()=>[1,0,0,1,x,y],copy:()=>({invert:()=>({point:p=>({x:p.x-x,y:p.y-y})})})};},
        getClientRect(){measurements++;return{x:this.x,y:this.y,width:this.attrs.width,height:this.attrs.height};},
        getSceneFunc:()=>scene||((_context,node)=>_context.draws.push(node.attrs.fill)),sceneFunc(fn){scene=fn;},
        globalCompositeOperation:()=> 'source-over',measurements:()=>measurements,
        draw(){const context={draws:[],polygons:[],save(){},restore(){},beginPath(){},moveTo(x,y){this.polygons.push([x,y]);},lineTo(x,y){this.polygons.push([x,y]);},closePath(){},clip(){this.clipped=true;}};scene(context,this);return context;}};
    return shape;
}
test('dark mode keeps source black ink on white task images without changing the model or the display palette',()=>{
    T.surfaces([paper(100,100,200,100)]);const shape=inkShape();T.paint(shape,true);
    assert.deepEqual(shape.draw().draws,['#202631']);assert.equal(shape.attrs.fill,'#edf0f5');
    T.paint(shape,false);assert.deepEqual(shape.draw().draws,['#202631']);assert.equal(shape.attrs.fill,'#202631');
    T.surfaces([]);
});
test('a stroke crossing an image boundary uses source ink only in the clipped image area',()=>{
    T.surfaces([paper(100,100,200,100)]);const shape=inkShape(90,110,40,20);T.paint(shape,true);
    const drawn=shape.draw();assert.deepEqual(drawn.draws,['#edf0f5','#202631']);assert.equal(drawn.clipped,true);
    assert.deepEqual(drawn.polygons,[[10,-10],[210,-10],[210,90],[10,90]]);assert.equal(shape.attrs.fill,'#edf0f5');T.surfaces([]);
});
test('paper contrast follows moved images and ink, and removing the image restores dark-canvas contrast',()=>{
    T.surfaces([paper(100,100,200,100)]);const shape=inkShape();T.paint(shape,true);assert.deepEqual(shape.draw().draws,['#202631']);
    T.surfaces([paper(300,100,200,100)]);assert.deepEqual(shape.draw().draws,['#edf0f5']);
    shape.x=310;assert.deepEqual(shape.draw().draws,['#202631']);
    T.surfaces([]);assert.deepEqual(shape.draw().draws,['#edf0f5']);
});
test('unchanged paper and geometry reuse the contrast clip across redraws instead of measuring every frame',()=>{
    const regions=[paper(100,100,200,100)];T.surfaces(regions);const shape=inkShape();T.paint(shape,true);
    for(let i=0;i<30;i++)shape.draw();assert.equal(shape.measurements(),1);
    assert.equal(T.surfaces(regions),false);shape.draw();assert.equal(shape.measurements(),1);
    shape.attrs.data='longer path';shape.draw();assert.equal(shape.measurements(),2);T.surfaces([]);
});
test('the bounding rectangle of a rotated photo does not falsely cover ink outside its actual corners',()=>{
    T.surfaces([{bounds:{x:100,y:100,width:200,height:200},points:[{x:200,y:100},{x:300,y:200},{x:200,y:300},{x:100,y:200}]}]);
    const shape=inkShape(105,105,20,20);T.paint(shape,true);const drawn=shape.draw();
    assert.deepEqual(drawn.draws,['#edf0f5','#202631']);assert.equal(drawn.clipped,true);T.surfaces([]);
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
