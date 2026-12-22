const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
function clock(isTeacher){
    let now='2026-11-29T08:07:06Z',tick;const element={hidden:true,textContent:''},events={};
    const elements={boardClock:element,teacherClock:{textContent:'',dataset:{}},boardStopwatch:{hidden:true,dataset:{}},boardStopwatchValue:{textContent:''},boardApp:{dataset:{view:'board'}}};
    class FakeDate extends Date{constructor(){super(now);}}
    const ctx={isTeacher,personalBoard:false,homeworkPanel:null,boardId:'sample',lessonTimer:{elapsed:()=>426},refreshPresence(){},$:id=>elements[id],Intl,Date:FakeDate,document:{hidden:false,addEventListener:(name,fn)=>{events[name]=fn;}},setInterval:(fn,delay)=>{assert.ok([1000,15000].includes(delay));if(delay===1000)tick=fn;}};
    vm.createContext(ctx);const start=source.indexOf('    function startClock('),end=source.indexOf('\n    async function boot',start);
    vm.runInContext(source.slice(start,end)+'\nstartClock();',ctx);
    return {element,elements,ctx,events,hasTimer:()=>!!tick,tick:()=>tick?.(),setNow:value=>{now=value;}};
}
test('the centered digital clock belongs only to students and the lesson stopwatch only to teachers',()=>{
    const staff=clock(true);assert.equal(staff.element.hidden,true);assert.equal(staff.elements.boardStopwatch.hidden,false);assert.equal(staff.elements.boardStopwatchValue.textContent,'00:07:06');
    assert.equal(staff.elements.teacherClock.textContent,'09:07:06');
    const student=clock(false);assert.equal(student.element.hidden,false);assert.equal(student.element.textContent,'09:07:06');assert.equal(student.elements.boardStopwatch.hidden,true);
    assert.match(html,/<time id="boardClock"[^>]+hidden><\/time>/);
    assert.match(source,/isTeacher=\['admin','teacher'\]\.includes\(currentUser.role\)/);
    assert.match(source,/bindControls\(\);startClock\(\)/);
    assert.ok(html.indexOf('id="boardClock"')<html.indexOf('id="workspace"'));
    assert.match(fs.readFileSync('static/whiteboard.css','utf8'),/\.board-clock[^}]+width:76px[^}]+font-variant-numeric:tabular-nums/);
});
test('clock uses current Warsaw time after backgrounding rather than accumulating timer ticks',()=>{
    const staff=clock(false);staff.ctx.document.hidden=true;staff.setNow('2026-07-01T21:59:59Z');staff.tick();assert.equal(staff.element.textContent,'09:07:06');
    staff.ctx.document.hidden=false;staff.events.visibilitychange();assert.equal(staff.element.textContent,'23:59:59');
    staff.setNow('2026-07-01T22:00:00Z');staff.tick();assert.equal(staff.element.textContent,'00:00:00');
    assert.equal(staff.element.dateTime,'2026-07-01T22:00:00.000Z');
});
test('the teacher lesson-time block highlights from xx:55 through xx:59, not just during minute 55',()=>{
    for(const summer of [false,true]){
        const staff=clock(true),student=clock(false),hour=summer?'12':'13',day=summer?'2026-07-01':'2026-11-29';
        for(const [minute,second,expected] of [['54','59','false'],['55','00','true'],['55','59','true'],['56','00','true'],['57','12','true'],['58','30','true'],['59','59','true'],['00','00','false']]){
            const stamp=`${day}T${hour}:${minute}:${second}Z`;
            staff.setNow(stamp);staff.tick();student.setNow(stamp);student.tick();
            assert.equal(staff.elements.teacherClock.dataset.hourEnd,expected,stamp);
            assert.equal(staff.elements.boardStopwatch.dataset.hourEnd,expected,stamp);
            assert.equal(student.elements.boardStopwatch.dataset.hourEnd,'false');
            assert.equal(student.elements.teacherClock.dataset.hourEnd,'false');assert.equal(student.element.dataset,undefined);
        }
    }
    const css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.match(css,/\.board-stopwatch \.board-teacher-clock\[data-hour-end="true"\][^}]+color:#fff/);
    assert.match(css,/:root\[data-board-theme="dark"\] #teacherClock\[data-hour-end="true"\]/);
    assert.match(css,/#boardStopwatch\[data-hour-end="true"\][^}]+background:#b42336/);
});
test('returning from a background tab recomputes the minute-55 highlight',()=>{
    const staff=clock(true);staff.ctx.document.hidden=true;staff.setNow('2026-11-29T13:55:01Z');staff.tick();assert.equal(staff.elements.teacherClock.dataset.hourEnd,'false');
    staff.ctx.document.hidden=false;staff.events.visibilitychange();assert.equal(staff.elements.teacherClock.dataset.hourEnd,'true');
    staff.setNow('2026-11-29T13:56:00Z');staff.tick();assert.equal(staff.elements.teacherClock.dataset.hourEnd,'true');
    staff.setNow('2026-11-29T14:00:00Z');staff.tick();assert.equal(staff.elements.teacherClock.dataset.hourEnd,'false');
});
test('hour-end highlighting resets across midnight and is independent of lesson duration',()=>{
    const staff=clock(true);staff.ctx.lessonTimer.elapsed=()=>0;
    staff.setNow('2026-11-29T22:59:59Z');staff.tick();assert.equal(staff.elements.boardStopwatch.dataset.hourEnd,'true');assert.equal(staff.elements.boardStopwatchValue.textContent,'00:00:00');
    staff.setNow('2026-11-29T23:00:00Z');staff.tick();assert.equal(staff.elements.boardStopwatch.dataset.hourEnd,'false');
});
