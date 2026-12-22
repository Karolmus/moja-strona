const test=require('node:test'),assert=require('node:assert/strict');
const T=require('../static/whiteboard-toolbar.js');
const defaults=[{id:'hand',group:'primary',hidden:false,fixed:true},{id:'pen',group:'primary',hidden:false,fixed:true},{id:'line',group:'primary',hidden:false},{id:'calc',group:'extras',hidden:false}];
test('personal tool layouts preserve order, destination and visibility without changing defaults',()=>{
    const saved={items:[{id:'calc',group:'primary',hidden:false},{id:'line',group:'extras',hidden:true}]},result=T.normalize(saved,defaults);
    assert.deepEqual(result.items.map(item=>item.id),['calc','line','hand','pen']);assert.equal(result.items[1].hidden,true);assert.equal(defaults[2].hidden,false);
});
test('saved layouts cannot reveal unavailable tools or hide essential navigation and pen controls',()=>{
    const result=T.normalize({items:[null,{id:'showLessons',group:'primary'},{id:'hand',group:'extras',hidden:true},{id:'hand'},{id:'pen',group:'authoring',hidden:true},{id:'line',group:'constructor'}]},defaults);
    assert.equal(result.items.length,4);assert.deepEqual(result.items[0],defaults[0]);assert.deepEqual(result.items[1],defaults[1]);assert.equal(result.items[2].group,'primary');
});
test('reordering skips unrelated groups and resets safely with missing or malformed preferences',()=>{
    const settings=T.normalize(null,defaults),moved=T.move(settings,'line',-1);
    assert.deepEqual(moved.items.map(item=>item.id),['hand','line','pen','calc']);assert.equal(settings.items[1].id,'pen');
    assert.deepEqual(T.normalize({items:'invalid'},defaults).items,defaults);assert.deepEqual(T.move(settings,'unknown',1),settings);
});
