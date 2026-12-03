const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/class-exam-results.js','utf8');
function fixture(fetch){
    let destination='';const ctx={window:{apiFetch:fetch},Intl,Date,Map,document:{createElement:()=>({})},location:{assign:url=>{destination=url;}}};
    vm.createContext(ctx);vm.runInContext(source,ctx);const classes=new Set(),children=[],button={title:'Maj 2026',classList:{add:(...values)=>values.forEach(v=>classes.add(v))},appendChild:node=>children.push(node),setAttribute(){}};
    return {api:ctx.window.DSClassExamResults,button,classes,children,destination:()=>destination};
}
const row={source_id:'zadania/mp/2026/maj/2026_cke_p_m.json',board_id:'board-12345',completed_on:'2026-01-02'};
test('a classroom-completed paper shows the actual date and opens its board, without a fabricated score',async()=>{
    const f=fixture(async()=>({exams:[row]}));await f.api.refresh({id:1,role:'student'});
    assert.equal(f.api.decorate(f.button,{id:row.source_id}),true);assert.ok(f.classes.has('complete'));
    assert.match(f.children[0].textContent,/Na zajęciach · 02\.01\.2026/);assert.doesNotMatch(f.children[0].textContent,/%|pkt/);
    f.button.onclick();assert.equal(f.destination(),'tablica.html?board=board-12345');
});
test('classroom marks are cleared on account changes and late responses cannot leak between students',async()=>{
    const pending=[],f=fixture(()=>new Promise(resolve=>pending.push(resolve)));
    const first=f.api.refresh({id:1,role:'student'}),second=f.api.refresh({id:2,role:'student'});
    pending[1]({exams:[]});await second;pending[0]({exams:[row]});await first;
    assert.equal(f.api.decorate(f.button,{id:row.source_id}),false);
    await f.api.refresh({id:3,role:'teacher'});assert.equal(pending.length,2);
});
