const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
function clock(isTeacher){
    let now='2026-11-29T08:07:06Z',tick;const element={hidden:true,textContent:''},events={};
    class FakeDate extends Date{constructor(){super(now);}}
    const ctx={isTeacher,$:()=>element,Intl,Date:FakeDate,document:{hidden:false,addEventListener:(name,fn)=>{events[name]=fn;}},setInterval:(fn,delay)=>{assert.equal(delay,1000);tick=fn;}};
    vm.createContext(ctx);const start=source.indexOf('    function startClock('),end=source.indexOf('\n    async function boot',start);
    vm.runInContext(source.slice(start,end)+'\nstartClock();',ctx);
    return {element,ctx,events,hasTimer:()=>!!tick,tick:()=>tick?.(),setNow:value=>{now=value;}};
}
test('the digital clock is only activated for staff, with a stable footprint beside zoom controls',()=>{
    const staff=clock(true);assert.equal(staff.element.hidden,false);assert.equal(staff.element.textContent,'09:07:06');assert.equal(staff.hasTimer(),true);
    const student=clock(false);assert.equal(student.element.hidden,true);assert.equal(student.hasTimer(),false);
    assert.match(html,/<time id="boardClock"[^>]+hidden><\/time>/);
    assert.match(source,/isTeacher=\['admin','teacher'\]\.includes\(currentUser.role\)/);
    assert.match(source,/bindControls\(\);startClock\(\)/);
    assert.match(fs.readFileSync('static/whiteboard.css','utf8'),/\.board-clock[^}]+width:76px[^}]+font-variant-numeric:tabular-nums/);
});
test('clock uses current Warsaw time after backgrounding rather than accumulating timer ticks',()=>{
    const staff=clock(true);staff.ctx.document.hidden=true;staff.setNow('2026-07-01T21:59:59Z');staff.tick();assert.equal(staff.element.textContent,'09:07:06');
    staff.ctx.document.hidden=false;staff.events.visibilitychange();assert.equal(staff.element.textContent,'23:59:59');
    staff.setNow('2026-07-01T22:00:00Z');staff.tick();assert.equal(staff.element.textContent,'00:00:00');
    assert.equal(staff.element.dateTime,'2026-07-01T22:00:00.000Z');
});
