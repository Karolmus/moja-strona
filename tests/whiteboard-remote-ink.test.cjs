const test=require('node:test'),assert=require('node:assert/strict'),ink=require('../static/whiteboard-remote-ink.js');
const pen=points=>({type:'pen',x:5,y:10,color:'#202631',stroke:3,smooth:true,points});
test('remote ink reveals a received segment continuously rather than jumping between network packets',()=>{
    const value=pen([0,0,100,0]),motion=ink.create(value,0,80);
    assert.equal(motion.frame(0).distance,0);assert.equal(motion.frame(40).distance,50);assert.deepEqual(motion.frame(40).value.points,[0,0,50,0]);
    assert.equal(motion.frame(80).done,true);assert.equal(motion.frame(80).value,value);
    motion.update(pen([0,0,100,0,100,100]),80,80);
    assert.deepEqual(motion.frame(120).value.points,[0,0,100,0,100,50]);assert.equal(motion.frame(160).distance,200);
});
test('new packets continue from the visible frontier and preserve aligned pen pressures',()=>{
    const first={...pen([0,0,100,0]),pressure:true,pressures:[.2,.8]},copy=structuredClone(first),motion=ink.create(first,100,100);
    assert.deepEqual(motion.frame(150).value.pressures,[.2,.5]);
    motion.update({...first,points:[0,0,100,0,200,0],pressures:[.2,.8,1]},150,100);
    assert.equal(motion.frame(150).distance,50);assert.equal(motion.frame(200).distance,125);
    const value=motion.frame(200).value;assert.equal(value.pressures.length,value.points.length/2);assert.ok(Math.abs(value.pressures.at(-1)-.85)<1e-9);assert.deepEqual(first,copy);
});
test('joining mid-stroke displays existing ink immediately and animates only its recent tail',()=>{
    const value=pen(Array.from({length:100},(_,i)=>[i*10,0]).flat()),motion=ink.create(value,0);
    assert.ok(motion.frame(0).distance>=900);assert.equal(motion.frame(80).distance,990);
});
test('dots, repeated samples, changed sampling density and independent peers stay bounded',()=>{
    const dot=ink.create(pen([0,0,0,0]),0);assert.equal(dot.frame(0).done,true);
    const value=pen([0,0,0,0,20,0]),motion=ink.create(value,0,80);assert.equal(motion.frame(40).distance,10);
    motion.update(pen([0,0,10,0,20,0,30,0]),40,40);assert.equal(motion.frame(40).distance,10);assert.equal(motion.frame(80).distance,30);
    const other=ink.create(pen([0,0,100,100]),0);assert.equal(motion.frame(1000).distance,30);assert.ok(other.frame(40).distance>70);
});
test('pointer motion stays continuous across packets, settles exactly and ignores duplicate positions',()=>{
    const motion=ink.pointer({x:0,y:20},0);assert.deepEqual(motion.frame(0),{x:0,y:20,done:true});
    motion.update({x:100,y:40},80);const halfway=motion.frame(160);assert.equal(halfway.x,50);assert.equal(halfway.y,30);
    motion.update({x:200,y:60},160);assert.deepEqual(motion.frame(160),{...halfway,done:false});
    motion.update({x:200,y:60},200);assert.deepEqual(motion.frame(320),{x:200,y:60,done:true});
    assert.deepEqual(motion.frame(10000),{x:200,y:60,done:true});
});
test('animation buffer adapts to network jitter without keeping old idle delays',()=>{
    const timing=ink.cadence();assert.equal(timing(0),160);assert.equal(timing(80),160);
    assert.ok(timing(250)>160);
    assert.equal(timing(10000),160);
    for(let t=10350;t<13000;t+=350){const value=timing(t);assert.ok(value>=160&&value<=260);}
});
