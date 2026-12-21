const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{createHash}=require('node:crypto');
const root='zadania/kurs/mp/lekcja_13',source=root+'/lekcja_13_uklady_rownan.json',tasks=JSON.parse(fs.readFileSync(source,'utf8')),html=fs.readFileSync('zadania.html','utf8');
function code(name){const start=html.indexOf(`function ${name}(`);assert.ok(start>=0,name);return html.slice(start,html.indexOf('\n}',start)+2);}
const ctx=vm.createContext({});vm.runInContext(fs.readFileSync('static/lib/mathjs/answers.min.js','utf8'),ctx);
for(const name of ['normalizeTypedAnswer','normalizeSymbolicExpression','normalizeAcceptedMathForm','tokenizeSymbolicExpression','symbolicExpressionVariables','evaluateSymbolicExpression','areSymbolicExpressionsEquivalent','isTypedAnswerCorrect','isEquationSpecialAnswer','splitEquationValues','splitPointCoordinates','parseIntegerAnswerSet','parseRealAnswerSet','isInputFieldAnswerCorrect','isEquationSolutionInput','getInputFields'])vm.runInContext(code(name),ctx);
const task=file=>tasks.find(t=>t.file===file),correct=(file,index,value)=>ctx.isInputFieldAnswerCorrect(value,ctx.getInputFields(task(file))[index]);

test('lesson 13 preserves the latest PDF, 20 numbered tasks, 31 points and lossless task bodies',()=>{
    assert.equal(tasks.length,20);assert.equal(tasks.reduce((n,t)=>n+t.maxPoints,0),31);
    assert.equal(createHash('sha256').update(fs.readFileSync(root+'/lekcja_13_uklady_rownan.pdf')).digest('hex'),'c2436d2105ff1a989b656f37bc83119e99b18990d542ce2363376b844b00711e');
    assert.deepEqual(['zadania','praca_domowa','zadania_powtorkowe'].map(part=>tasks.filter(t=>t.coursePart===part).length),[11,5,4]);
    for(const t of tasks){assert.equal(t.level,'matura_podstawowa');assert.ok(t.maxPoints>0&&t.hint&&t.tags.length);assert.equal(fs.readFileSync(root+'/'+t.file).subarray(8,16).toString(),'WEBPVP8L');}
    assert.equal(new Set(tasks.map(t=>t.file)).size,20);
});

test('lesson 13 is registered immediately after lesson 12 in all three catalogs',()=>{
    for(const [file,name] of [['zadania.html','TASK_SOURCES'],['admin.html','ADMIN_TASK_SOURCES'],['profil.html','PROFILE_SOURCES']]){
        const text=fs.readFileSync(file,'utf8'),sources=vm.runInNewContext(text.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\]);`))[1]),index=sources.findIndex(s=>s.path===source);
        assert.ok(index>0);assert.match(sources[index-1].path,/mp\/lekcja_12\//);assert.equal(sources[index].label,'Lekcja 13');assert.equal(sources[index].detail,'Układy równań');
        assert.equal(sources.filter(s=>s.path===source).length,1);
    }
});

test('keys follow the PDF and typed answers accept coordinates, units and equivalent fractions',()=>{
    for(const [file,answer] of Object.entries({'1.webp':'C','3.webp':'B','5.webp':'D','6.webp':'A','zd1.webp':'D','zd4.webp':'C','zp1.webp':'C','zp4.webp':'B'}))assert.equal(task(file).answer,answer);
    assert.deepEqual(task('2.webp').answer,['F','P']);assert.equal(task('2.webp').maxPoints,1);
    for(const t of tasks.filter(t=>t.type==='input'))for(const f of ctx.getInputFields(t)){
        assert.ok(ctx.isInputFieldAnswerCorrect(f.answers[0],f),t.file);assert.equal(ctx.isInputFieldAnswerCorrect('999999',f),false,t.file);
    }
    assert.ok(correct('4.webp',0,'10/2'));assert.ok(correct('4.webp',1,'1'));assert.equal(correct('4.webp',1,'5'),false);
    assert.ok(correct('7.webp',0,'(-8;8)'));assert.equal(correct('7.webp',0,'[-8;8]'),false);
    assert.ok(correct('9.webp',0,'18 kg'));assert.ok(correct('9.webp',1,'30 kilogramów'));
    assert.ok(correct('10.webp',0,'140 000 zł'));assert.ok(correct('zd5.webp',0,'500 PLN'));
    assert.ok(correct('zd2.webp',0,'0'));assert.equal(correct('zd2.webp',0,'1'),false);
    assert.ok(correct('zd3.webp',0,'(6/2;1)'));assert.equal(correct('zd3.webp',0,'(1,3)'),false);
    assert.ok(correct('zp2.webp',0,'144 m2'));assert.ok(correct('zp3.webp',0,'[-0,5;3]'));
});

function selection(answers,allOrNothing=true,maxPoints=1){
    const scores=[],currentTask={...task('8.webp'),allOrNothing,maxPoints},state={currentTask,currentTaskAnswered:false,multiSelection:new Set(),hintUsed:false,answerShown:false,
        getCorrectAnswers:task=>task.answer,taskMaxPoints:task=>task.maxPoints,scoreResultType:(n,max)=>n===max?'good':'bad',disableMCQ(){},document:{querySelectorAll:()=>[]},
        isCourseTask:()=>true,showCorrection(){},addProgress:(result,score)=>scores.push({result,...score})};
    vm.createContext(state);vm.runInContext(code('chooseMulti'),state);for(const answer of answers)state.chooseMulti(answer,{classList:{add(){},remove(){}}});return scores;
}
test('a point for task 8 requires both B and E in either order; every other pair scores zero',()=>{
    assert.equal(task('8.webp').allOrNothing,true);
    for(let i=0;i<6;i++)for(let j=i+1;j<6;j++){
        const pair=['ABCDEF'[i],'ABCDEF'[j]],scores=selection(pair),good=pair.join('')==='BE';assert.equal(scores.length,1);assert.equal(scores[0].earnedPoints,good?1:0,pair.join(''));
    }
    assert.equal(selection(['E','B'])[0].earnedPoints,1);assert.equal(selection(['B']).length,0);
    assert.equal(selection(['B','A'],false,2)[0].earnedPoints,1);
});
