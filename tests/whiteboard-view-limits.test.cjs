const test=require('node:test'),assert=require('node:assert/strict'),M=require('../static/whiteboard-model.js');
test('vertical panning stops exactly 200 world-grid cells below the lowest object at every zoom',()=>{
    for(const scale of [.15,.5,1,2,4])for(const bottom of [0,1200,8000]){
        const height=900,top=120,y=M.viewY(-1e9,scale,height,0,bottom,top),upper=top;
        assert.ok(y<=upper);assert.equal(y,Math.min(upper,height-(bottom+200*28)*scale));
        assert.equal(M.viewY(1e9,scale,height,0,bottom,top),upper);
        assert.equal(M.viewY(y,scale,height,0,bottom,top),y);
    }
    assert.equal(M.viewY(-1e9,1,900,-280,400,120),-5100);
});
test('graph grid origins are world-aligned and do not move when changing zoom',()=>{
    const value={type:'diagram',shape:'axes',x:137,y:199,width:448,height:392},snapped=M.snapDiagram(value);
    assert.equal((snapped.x+224)%28,0);assert.equal((snapped.y+196)%28,0);
    for(const scale of [.5,1,2]){
        assert.equal((snapped.x+224)*scale%(28*scale),0);
        assert.equal((snapped.y+196)*scale%(28*scale),0);
    }
});
