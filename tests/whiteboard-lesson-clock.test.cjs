const test=require('node:test'),assert=require('node:assert/strict'),C=require('../static/whiteboard-lesson-clock.js');
test('lesson timer interpolates only for the remaining shared-presence lease, then pauses',()=>{
    let now=0;const timer=C.create(()=>now);timer.sync({seconds:20,remaining:35,at:100});now=10000;assert.equal(timer.elapsed(),30);now=100000;assert.equal(timer.elapsed(),55);
    timer.sync({seconds:55,remaining:0,at:200});now=200000;assert.equal(timer.elapsed(),55);
    timer.sync({seconds:55,remaining:35,at:300});now+=5000;assert.equal(timer.elapsed(),60);
});
test('older poll responses cannot replace a newer pause or resume, and board switches reset time',()=>{
    let now=0;const timer=C.create(()=>now);timer.sync({seconds:12,remaining:0,at:200});timer.sync({seconds:10,remaining:35,at:190});now=50000;assert.equal(timer.elapsed(),12);
    timer.reset();assert.equal(timer.elapsed(),0);timer.sync({seconds:2,remaining:0,at:100});assert.equal(timer.elapsed(),2);
});
