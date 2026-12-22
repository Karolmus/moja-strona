const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{createHash}=require('node:crypto');
const html=fs.readFileSync('zadania.html','utf8');
const configs=[
    ['lekcja_11','lekcja_11_nierownosci',24,41,'017035d58454d928468af3f82599764fafffb9de6d7a0fde8111976985662a90'],
    ['lekcja_12','lekcja_12_wartosc_bezwzgledna',25,35,'04ef94625129abd541787f919c769275492d1db4e1ff25891563fc9a9c67f743'],
    ['test_lekcje_7_10','test_lekcje_7_10',10,15,'52439f7bab748c36898544a29867d79784e144f6b7af21bad7d9f311a6109e70'],
    ['test_lekcje_7_10_b','test_lekcje_7_10_b',10,15,'f277cd87e543ae80aa0a77ebd9f430fb5b41524a5ba293b2b4c233ead39aac7c'],
];
const sets=configs.map(([directory,stem])=>JSON.parse(fs.readFileSync(`zadania/kurs/mp/${directory}/${stem}.json`,'utf8')));
function functionSource(name){const start=html.indexOf(`function ${name}(`);assert.ok(start>=0,name);return html.slice(start,html.indexOf('\n}',start)+2);}
const context=vm.createContext({});vm.runInContext(fs.readFileSync('static/lib/mathjs/answers.min.js','utf8'),context);
for(const name of ['normalizeTypedAnswer','normalizeSymbolicExpression','normalizeAcceptedMathForm','tokenizeSymbolicExpression','symbolicExpressionVariables','evaluateSymbolicExpression','areSymbolicExpressionsEquivalent','isTypedAnswerCorrect','isEquationSpecialAnswer','splitEquationValues','splitPointCoordinates','parseIntegerAnswerSet','parseRealAnswerSet','isInputFieldAnswerCorrect','isEquationSolutionInput','getInputFields'])vm.runInContext(functionSource(name),context);
function correct(set,file,index,value){return context.isInputFieldAnswerCorrect(value,context.getInputFields(sets[set].find(task=>task.file===file))[index]);}

test('all 69 tasks preserve PDF numbering, point values, latest PDFs and lossless 200 dpi images',()=>{
    for(const [index,[directory,stem,count,points,hash]] of configs.entries()){
        const tasks=sets[index],folder=`zadania/kurs/mp/${directory}`;assert.equal(tasks.length,count);assert.equal(tasks.reduce((sum,t)=>sum+t.maxPoints,0),points);
        assert.equal(new Set(tasks.map(t=>t.file)).size,count);
        assert.equal(createHash('sha256').update(fs.readFileSync(`${folder}/${stem}.pdf`)).digest('hex'),hash);
        for(const task of tasks){
            assert.equal(task.level,'matura_podstawowa');assert.ok(task.title&&task.tags.length&&task.maxPoints>0);
            const image=fs.readFileSync(path.join(folder,task.file));assert.equal(image.subarray(8,16).toString(),'WEBPVP8L');assert.ok(image.length>300,task.file);
        }
    }
    assert.deepEqual(sets.slice(0,2).map(tasks=>['zadania','praca_domowa','zadania_powtorkowe'].map(part=>tasks.filter(t=>t.coursePart===part).length)),[[12,8,4],[14,7,4]]);
});

test('student, teacher/admin and profile catalogs contain both tests before lessons 11 and 12',()=>{
    for(const [file,name] of [['zadania.html','TASK_SOURCES'],['admin.html','ADMIN_TASK_SOURCES'],['profil.html','PROFILE_SOURCES']]){
        const text=fs.readFileSync(file,'utf8'),sources=vm.runInNewContext(text.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`))[1]);
        const selected=configs.map(([directory,stem])=>sources.filter(s=>s.path===`zadania/kurs/mp/${directory}/${stem}.json`));
        assert.ok(selected.every(items=>items.length===1));
        const entries=[selected[2][0],selected[3][0],selected[0][0],selected[1][0]],indexes=entries.map(e=>sources.indexOf(e));
        assert.deepEqual(indexes,[indexes[0],indexes[0]+1,indexes[0]+2,indexes[0]+3]);assert.match(sources[indexes[0]-1].path,/mp\/lekcja_10\//);
        assert.deepEqual(entries.map(e=>e.label),['Test 7-10 (A)','Test 7-10 (B)','Lekcja 11','Lekcja 12']);
        assert.equal(entries[0].kind,'test');assert.equal(entries[1].optional,true);
        if(file==='zadania.html')assert.ok(entries.slice(0,2).every(e=>e.manualTestFinish&&e.detail==='60 minut'));
    }
});

test('all typed answer keys accept themselves, reject incorrect values and retain set/formula helpers',()=>{
    for(const tasks of sets)for(const task of tasks.filter(t=>t.type==='input'))for(const field of context.getInputFields(task)){
        assert.ok(context.isInputFieldAnswerCorrect(field.answers[0],field),task.title+': '+field.label+' = '+field.answers[0]);
        assert.equal(context.isInputFieldAnswerCorrect('999999',field),false,task.title+': '+field.label);
        if(field.control==='interval')assert.ok(field.mathTools.includes('empty-set')&&field.mathTools.includes('reals')&&field.mathTools.includes('fraction'));
    }
    for(const answer of ['f(x)=-0.5x²+2x+6','-1/2*(x+2)*(x-6)'])assert.ok(correct(0,'12.webp',0,answer),answer);
    assert.ok(correct(0,'11.webp',0,'{}'));assert.equal(correct(0,'11.webp',0,'R'),false);
    assert.ok(correct(0,'zd4.webp',0,'{1;0;-1;-2;-3}'));assert.equal(correct(0,'zd4.webp',0,'[-3;2)'),false);
    assert.ok(correct(0,'zd5.webp',0,'(-∞;-0,5] U [4;+∞)'));assert.ok(correct(0,'zd6.webp',0,'[-3;5]'));
    assert.ok(correct(0,'zd7.webp',0,'ℝ'));assert.equal(correct(0,'zd7.webp',0,'{-4}'),false);
    assert.ok(correct(0,'zd8.webp',0,'f(x)=2(x-1)(x-7)'));
    assert.ok(correct(1,'6.webp',0,'{4;-8/6}'));assert.ok(correct(1,'zd2.webp',0,'{3;-11}'));
    assert.equal(correct(1,'zd2.webp',0,'{2;-0,4}'),false);
    assert.ok(correct(1,'zd7.webp',0,'(-inf;-2) U (7;inf)'));
    assert.ok(correct(1,'14.webp',0,'(-∞;-4/3]∪[2;+∞)'));assert.ok(correct(1,'14.webp',1,'{4;3;2;-2;-3;-4}'));
    assert.ok(correct(2,'7.webp',0,'f(x)=0.5*x^2+2*x-6'));
    assert.ok(correct(3,'8.webp',0,'(-inf;-3) U (-3;2) U (2;inf)'));assert.ok(correct(3,'8.webp',1,'(3;4/6)'));
    assert.ok(correct(3,'9.webp',0,'(9;+∞)'));assert.equal(correct(3,'9.webp',0,'[9;+∞)'),false);
});

test('updated absolute-value equation and homework diagrams use the new answer keys',()=>{
    assert.equal(sets[1].find(t=>t.file==='11.webp').answer,'B');
    assert.equal(sets[1].find(t=>t.file==='zd4.webp').answer,'B');
    assert.equal(sets[1].find(t=>t.file==='zd5.webp').answer,'D');
    assert.equal(sets[1].find(t=>t.file==='zd6.webp').answer,'C');
    assert.deepEqual(sets[2].slice(0,6).map(t=>t.answer),['C','B','A','D','B','A']);
    assert.deepEqual(sets[3].slice(0,6).map(t=>t.answer),['D','D','C','A','B','B']);
    for(const task of [...sets[0],...sets[1]].filter(t=>t.type==='true_false')){assert.deepEqual(task.answer,['P','F']);assert.equal(task.maxPoints,1);}
});

test('finite solution lists accept omitted braces and any order without confusing lists with intervals',()=>{
    for(const answer of ['-11;3','3;-11',' −11 ; 3 ','(-11);(3)','-22/2;6/2','{-11;3}','-11,3','3, -11','(-11),3','-22/2,6/2'])assert.ok(correct(1,'zd2.webp',0,answer),answer);
    for(const answer of ['-11;4','3','-11;3;4','[-11;3]','(-11;3)','[-11,3]','(-11,3)','-11,4','-11,3,4','R','∅','-11;',';3','-11,',',3','-11,,3'])assert.equal(correct(1,'zd2.webp',0,answer),false,answer);
    assert.ok(correct(1,'6.webp',0,'4;-8/6'));assert.ok(correct(0,'zd4.webp',0,'1;0;-1;-2;-3'));
    assert.equal(correct(0,'zd6.webp',0,'-3;5'),false);
    const parse=value=>JSON.parse(JSON.stringify(context.parseRealAnswerSet(value)));
    assert.deepEqual(parse('-11,5;3,25'),parse('{-11,5;3,25}'));
    assert.deepEqual(parse('3,5'),[[3.5,3.5,true,true]]);
    assert.ok(context.isInputFieldAnswerCorrect('3,5',{control:'interval',answers:['{3.5}']}));
    assert.equal(context.isInputFieldAnswerCorrect('3;5',{control:'interval',answers:['{3.5}']}),false);
    assert.ok(context.isInputFieldAnswerCorrect('1,5;2,5',{control:'interval',answers:['{1.5;2.5}']}));
    assert.equal(context.isInputFieldAnswerCorrect('1,5;2,5',{control:'interval',answers:['[1.5;2.5]']}),false);
});

test('test open tasks 7-10 require teacher assessment without exposing hints or losing final-answer inputs',()=>{
    for(const tasks of sets.slice(2)){
        assert.ok(tasks.every(t=>t.activityType==='test'&&t.coursePart==='praca_domowa'&&t.theme==='checkpoint-blue'&&!t.hint));
        assert.deepEqual(tasks.filter(t=>t.teacherGraded).map(t=>t.taskNumber),['7','8','9','10']);
        assert.ok(tasks.slice(6).every(t=>t.type==='input'&&t.inputs.length));
        assert.equal(tasks.at(-1).maxPoints,3);
    }
});

test('saved results unlock successive checkpoint stages in one load and failed requests never loop',async()=>{
    const loaded=new Set(),requested=[],rows=['first','second','lesson','failed','optional'].map(id=>({id,category:'kurs',level:'mp',optional:id==='optional'}));
    const ctx={TASK_SOURCES:rows,selectedLevel:'mp',unlockedCourseSourcesPreloadPromise:null,Set,Promise,console:{warn(){}},
        getSourceMeta:value=>value,isTaskSourceLoaded:id=>loaded.has(id),isCourseCategory:()=>true,renderSourceSelector(){},
        isCourseSourceVisible:source=>source.id==='first'||source.id==='failed'||source.id==='second'&&loaded.has('first')||source.id==='lesson'&&loaded.has('second'),
        ensureTaskSourceLoaded:async id=>{requested.push(id);if(id==='failed')throw Error('offline');loaded.add(id);}};
    vm.createContext(ctx);vm.runInContext(functionSource('preloadUnlockedCourseSources'),ctx);await ctx.preloadUnlockedCourseSources();
    assert.deepEqual(requested,['first','failed','second','lesson']);assert.equal(ctx.unlockedCourseSourcesPreloadPromise,null);
    await ctx.preloadUnlockedCourseSources();assert.equal(requested.filter(id=>id==='failed').length,2);
});
