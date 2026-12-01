const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('zadania.html','utf8');
function functionSource(name){
    const start=html.indexOf(`function ${name}(`);assert.ok(start>=0,name);
    return html.slice(start,html.indexOf('\n}',start)+2);
}
function fixture({level='matura_podstawowa',secondStage=false}={}){
    const prefix=`zadania/kurs/${level==='matura_podstawowa'?'mp':'eo'}/`;
    const lesson=number=>({id:prefix+`lekcja_${number}/lekcja.json`,category:'kurs',level,label:`Lekcja ${number}`});
    const checkpoint=range=>({id:prefix+`test_lekcje_${range}/test.json`,category:'kurs',level,kind:'test'});
    const first=checkpoint('1_6'),second=checkpoint('7_12');
    const sources=[...Array.from({length:6},(_,i)=>lesson(i+1)),first,
        {...first,id:prefix+'test_lekcje_1_6_b/test.json',optional:true},
        {...first,id:prefix+'test_lekcje_1_6_trudniejszy/test.json',optional:true},
        ...Array.from({length:secondStage?6:4},(_,i)=>lesson(i+7)),
        ...(secondStage?[second,lesson(13)]:[])];
    const saved=new Map(),unloaded=new Set();
    const ctx={TASK_SOURCES:sources,selectedCategory:'kurs',selectedLevel:level,isLoggedInStudent:true,loggedUser:{role:'student'},
        COURSE_COMPLETION_RESULTS:new Set(['good','medium','bad','video']),getSourceMeta:source=>source,
        isTaskSourceLoaded:id=>!unloaded.has(id),getSourceCompletionTasks:source=>[0,1].map(index=>({key:source.id+':'+index})),
        getSavedProgressItem:task=>saved.get(task.key),document:{createElement:tag=>({tag,textContent:'',href:''}),createTextNode:text=>({textContent:text})}};
    vm.createContext(ctx);
    for(const name of ['getCourseSourceSequence','getPreviousCourseCheckpoint','isCheckpointStageComplete','isCourseSourceVisible',
        'pendingCourseCheckpoint','renderCourseUnlockNotice','courseTestRange','courseTestVariant'])vm.runInContext(functionSource(name),ctx);
    const notice={hidden:false,children:[],replaceChildren(){this.children=[];},append(...nodes){this.children.push(...nodes);}};
    const complete=(source,result='good')=>[0,1].forEach(index=>saved.set(source.id+':'+index,{result}));
    return {ctx,notice,sources,first,second,complete,saved,unloaded};
}
test('MP and EO show a small notice below lessons, linking directly to the required A test',()=>{
    for(const level of ['matura_podstawowa','egzamin_osmoklasisty']){
        const {ctx,notice,first}=fixture({level});ctx.renderCourseUnlockNotice(notice);
        assert.equal(notice.hidden,false);assert.equal(notice.children[1].textContent,'Test 1-6 (A)');
        const url=new URL(notice.children[1].href,'https://example.test/');assert.equal(url.searchParams.get('category'),'testy');assert.equal(url.searchParams.get('test'),first.id);
        assert.equal(notice.children.map(node=>node.textContent).join(''),'Kolejne lekcje odblokują się po wykonaniu testu ćwiartkowego Test 1-6 (A).');
    }
    assert.match(html,/id="sourceList"><\/div>\s*<p class="course-package-note" id="courseUnlockNotice" hidden>/);
});
test('a skipped, partly answered or not yet loaded test keeps the notice visible',()=>{
    const {ctx,notice,first,complete,saved,unloaded}=fixture();
    saved.set(first.id+':0',{result:'good'});ctx.renderCourseUnlockNotice(notice);assert.equal(notice.hidden,false);
    complete(first,'skipped');ctx.renderCourseUnlockNotice(notice);assert.equal(notice.hidden,false);
    complete(first);unloaded.add(first.id);ctx.renderCourseUnlockNotice(notice);assert.equal(notice.hidden,false);
});
test('finishing A removes the notice regardless of score, without requiring B or C',()=>{
    for(const result of ['good','medium','bad','video']){
        const {ctx,notice,first,complete}=fixture();ctx.renderCourseUnlockNotice(notice);complete(first,result);ctx.renderCourseUnlockNotice(notice);
        assert.equal(notice.hidden,true);assert.equal(notice.children.length,0);
    }
});
test('a later locked package names its own checkpoint instead of the completed first test',()=>{
    const {ctx,notice,first,second,complete}=fixture({secondStage:true});complete(first);ctx.renderCourseUnlockNotice(notice);
    assert.equal(notice.hidden,false);assert.equal(notice.children[1].textContent,'Test 7-12 (A)');
    assert.equal(new URL(notice.children[1].href,'https://example.test/').searchParams.get('test'),second.id);
    complete(second);ctx.renderCourseUnlockNotice(notice);assert.equal(notice.hidden,true);
});
test('notice is absent for staff, guests, school preparation and outside the course',()=>{
    for(const change of [{loggedUser:{role:'admin'}},{loggedUser:{role:'teacher'}},{isLoggedInStudent:false},
        {loggedUser:{role:'student',learning_mode:'school'}},{selectedCategory:'testy'},{selectedCategory:'egzaminy'}]){
        const {ctx,notice}=fixture();ctx.renderCourseUnlockNotice(notice);Object.assign(ctx,change);ctx.renderCourseUnlockNotice(notice);
        assert.equal(notice.hidden,true);assert.equal(notice.children.length,0);
    }
});
test('no pending package means no misleading promise about unavailable lessons',()=>{
    const {ctx,notice,sources}=fixture();sources.splice(9);ctx.renderCourseUnlockNotice(notice);assert.equal(notice.hidden,true);
});
