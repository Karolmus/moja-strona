const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const bank = require('../static/training-tasks.js');
const graphs = require('../static/training-graphs.js');
const html = fs.readFileSync('trening.html', 'utf8');
const family = bank.generators.find(item => item.id === 'mp-linear-coefficients');
function seeded(seed = 19234){
  return () => {seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/2**32;};
}
function load(context, names){
  for(const name of names){
    const start = html.indexOf(`function ${name}(`);
    assert(start >= 0, name);
    vm.runInContext(html.slice(start, html.indexOf('\n}',start)+2), context);
  }
}

test('linear training varies signed integer/fractional slopes and integer intercepts with two readable grid points', () => {
  assert.equal(family.lesson, 'lesson_8');
  const random = seeded(), seen = new Set();
  let positive = false, negative = false, zero = false, fractional = false;
  for(const variant of family.variants) for(let index=0; index<2500; index++){
    const item = family.make(random,variant), {numerator:n,denominator:d,intercept:b} = item.parameters;
    assert.equal(item.answerMode,'coefficients');
    assert.equal(item.answer.a,n/d);
    assert.equal(item.answer.b,b);
    assert(Number.isInteger(b) && Math.abs(b)<=5);
    assert(item.graph && item.graph.type === 'linear');
    assert.equal(item.tex,'y=ax+b','The formula does not give away the coefficients');
    assert.equal(Number.isInteger(item.answer.a),variant === 'integer');
    const points = [];
    for(let x=-7; x<=7; x++) if(x%d === 0 && Math.abs(n*x/d+b)<=7) points.push([x,n*x/d+b]);
    assert(points.length>=2,JSON.stringify(item.parameters));
    const [[x1,y1],[x2,y2]] = points;
    assert(Math.abs((y2-y1)/(x2-x1)-item.answer.a)<1e-12);
    assert(Math.abs(y1-item.answer.a*x1-item.answer.b)<1e-12);
    assert(n!==0 || b!==0,'The constant zero graph must not disappear under the x-axis');
    positive ||= n>0; negative ||= n<0; zero ||= n===0; fractional ||= d>1;
    seen.add(JSON.stringify(item.graph));
  }
  assert(positive && negative && zero && fractional);
  assert(seen.size>=400,`Only ${seen.size} different graphs`);
});

test('all generated line segments are square-clipped and mathematically correct, including edge RNG values', () => {
  const random = seeded(7138);
  for(const variant of family.variants) for(const rng of [()=>0,()=>.999999,...Array(500).fill(random)]){
    const item = family.make(rng,variant), geometry = graphs.linearGeometry(item.graph);
    assert.deepEqual([geometry.low,geometry.high],[-8,8]);
    for(const [x,y] of geometry.segment){
      assert(x>=-8-1e-10 && x<=8+1e-10 && y>=-8-1e-10 && y<=8+1e-10);
      assert(Math.abs(y-item.answer.a*x-item.answer.b)<1e-10);
      assert(Math.abs(x)===8 || Math.abs(Math.abs(y)-8)<1e-10);
    }
    assert(geometry.segment[0][0]<geometry.segment[1][0]);
  }
  for(const graph of [{numerator:1,denominator:0,intercept:0},{numerator:Infinity,denominator:1,intercept:0},
    {numerator:1,denominator:2,intercept:1.5}]) assert.throws(()=>graphs.linearGeometry(graph));
});

function fakeCanvas(width){
  const paths=[], labels=[], fills=[];
  let points=[];
  const context={setTransform(){},fillRect(){},save(){},restore(){},rect(){},clip(){},
    beginPath(){points=[];},moveTo(x,y){points.push([x,y]);},lineTo(x,y){points.push([x,y]);},closePath(){},
    stroke(){paths.push({points:[...points],color:this.strokeStyle,width:this.lineWidth});},
    fill(){fills.push({points:[...points],color:this.fillStyle});},
    fillText(text,x,y){labels.push({text,x,y,font:this.font});}};
  const canvas={getBoundingClientRect:()=>({width}),getContext:()=>context};
  return {canvas,paths,labels,fills};
}
test('plots retain the Python grid, Arial, purple line, filled arrows and sharp device-pixel backing', () => {
  for(const width of [240,300,400]) for(const ratio of [1,2,3]){
    const {canvas,paths,labels,fills} = fakeCanvas(width);
    graphs.draw(canvas,{numerator:-3,denominator:2,intercept:4},ratio);
    assert.equal(canvas.width,Math.round(width*ratio));
    assert.equal(canvas.height,canvas.width);
    assert.equal(paths.filter(path=>path.color==='#bbbbbb' && path.width===.45).length,30);
    assert.equal(paths.filter(path=>path.color==='#702fa0' && path.width===1.5).length,1);
    assert.equal(fills.filter(path=>path.points.length===3 && path.color==='black').length,2);
    assert.equal(labels.filter(label=>label.text==='0').length,1);
    assert(labels.some(label=>label.text==='x') && labels.some(label=>label.text==='y'));
    assert(labels.every(label=>label.x>=0 && label.x<=width && label.y>=0 && label.y<=width));
    assert(labels.every(label=>/Arial/.test(label.font)));
  }
});

test('the coefficients selector stays active while ordinary lesson 8 tasks are retained but suspended', () => {
  const context=vm.createContext({GENERATORS:bank.generators,state:{level:'mp',topic:'linear_coefficients',reviewTopic:''},
    choice:items=>items[0]});
  const start=html.indexOf('const LEVELS =');
  vm.runInContext(html.slice(start,html.indexOf('\n};',start)+3),context);
  load(context,['enabledTrainingLessons','generatorPool','taskKey']);
  assert.deepEqual(Array.from(context.generatorPool(),item=>item.id),[family.id]);
  context.state.topic='lesson_8';
  assert.equal(context.generatorPool().length,0);
  assert.deepEqual(bank.generators.filter(item=>item.level === 'mp' && item.lesson === 'lesson_8').map(item=>item.id),['mp-slope','mp-zero',family.id]);
  const first=family.make(()=>0,'integer'), second=family.make(()=>.999999,'integer');
  for(const item of [first,second]) Object.assign(item,{lessonId:family.lesson,topicId:family.topic});
  assert.notEqual(context.taskKey(first),context.taskKey(second),'Different graphs have distinct repetition keys');
  const plain={lessonId:'lesson_2',topicId:'logs',familyId:'mp-log-power',instruction:'Text',tex:'2^x',answer:2};
  assert.equal(context.taskKey(plain),'mp|lesson_2|logs|mp-log-power|Text|2^x|2','Existing repetition keys stay compatible');
});

function answerContext(){
  const makeInput=()=>({value:'',className:'answer-input',classList:{remove(){}},
    setAttribute(name,value){this[name]=value;},focus(){context.focused=this;}});
  const context=vm.createContext({state:{running:true,finished:false,answerLocked:false,correct:0,mistakes:0,
    streak:0,bestStreak:0,totalAnswerTime:0,taskStartedAt:1000,reviewTopic:'',
    currentTask:{answerMode:'coefficients',answer:{a:-.5,b:3},topicId:'linear'}},
    answerRow:{classList:{toggle(name,on){this[name]=on;}}},answerLabel:{},interceptField:{},
    keypad:{},yesNoControls:{},yesButton:{focus(){}},noButton:{},submitButton:{},skipButton:{},
    performance:{now:()=>2500},setStatus(text,type){context.status={text,type};},updateStats(){context.updated=true;},
    advanceAfterAnswer(delay){context.delay=delay;}});
  context.answerInput=makeInput(); context.interceptInput=makeInput(); context.activeAnswerInput=context.answerInput;
  load(context,['normalizeAnswer','isCorrectAnswer','isYesNoTask','updateAnswerMode','submitAnswer','markWrong',
    'skipTask','formatAnswer','formatAnswerForMode','formatTaskAnswer','appendKey','submitTrainingInput']);
  return context;
}
test('two coefficient fields accept equivalent fractions/decimals, score once, lock, and report exact errors', () => {
  for(const answer of ['-1/2','−2/4','-0,5','-0.5']){
    const context=answerContext(); context.answerInput.value=answer; context.interceptInput.value='3,0';
    context.submitAnswer(); context.submitAnswer();
    assert.equal(context.state.correct,1);
    assert.equal(context.state.mistakes,0);
    assert.equal(context.state.totalAnswerTime,1.5);
    assert.equal(context.answerInput.className,'answer-input good');
    assert.equal(context.interceptInput.className,'answer-input good');
    assert.equal(context.delay,260);
  }
  const context=answerContext(); context.answerInput.value='-1/2'; context.interceptInput.value='-3';
  context.submitAnswer();
  assert.equal(context.state.correct,0); assert.equal(context.state.mistakes,1);
  assert.equal(context.answerInput.className,'answer-input good');
  assert.equal(context.interceptInput.className,'answer-input bad');
  assert.equal(context.status.text,'Wynik: a = -1/2, b = 3');
  assert(!context.isCorrectAnswer(null,0));
});

test('incomplete or malformed pairs do not consume a task, and Enter moves to b before submitting', () => {
  const context=answerContext(); context.answerInput.value='-1/2';
  context.submitTrainingInput(); assert.equal(context.focused,context.interceptInput);
  for(const bad of ['', '1/0', 'alert(1)']){
    context.interceptInput.value=bad; context.submitAnswer();
    assert.equal(context.state.mistakes,0); assert(!context.state.answerLocked);
  }
  context.interceptInput.value='3'; context.submitTrainingInput(); assert.equal(context.state.correct,1);
});

test('the keypad edits the focused coefficient and answer modes restore ordinary numeric/yes-no training', () => {
  const context=answerContext(); context.updateAnswerMode();
  assert.equal(context.answerLabel.hidden,false); assert.equal(context.interceptField.hidden,false);
  assert.equal(context.submitButton.hidden,false);
  assert.equal(context.answerInput['aria-label'],'Współczynnik a');
  context.appendKey('1'); context.appendKey('fraction'); context.appendKey('2'); context.appendKey('minus');
  assert.equal(context.answerInput.value,'-1/2');
  context.activeAnswerInput=context.interceptInput; context.appendKey('3');
  assert.equal(context.interceptInput.value,'3'); assert.equal(context.answerInput.value,'-1/2');
  context.state.currentTask={answer:2}; context.updateAnswerMode();
  assert.equal(context.interceptField.hidden,true); assert.equal(context.interceptInput.disabled,true);
  assert.equal(context.answerLabel.hidden,true); assert.equal(context.submitButton.hidden,true);
  assert.equal(context.answerInput['aria-label'],'Odpowiedź');
  context.state.currentTask={answer:1,answerMode:'yes-no'}; context.updateAnswerMode();
  assert.equal(context.yesNoControls.hidden,false); assert.equal(context.answerRow.hidden,true);
  context.state.running=false; context.updateAnswerMode(); assert.equal(context.yesNoControls.hidden,true);
});

test('switching questions destroys graph observers and the graph never uses a remote image endpoint', () => {
  const content={children:[],replaceChildren(node){this.children=[node];},appendChild(node){this.children.push(node);}};
  let destroyed=0, mounted=0;
  const context=vm.createContext({trainingGraph:null,problemStartPrompt:{},problemText:content,
    document:{createElement:()=>({})},katex:{render(){}},
    DSSpeedGraphs:{mount(){mounted++;return {destroy(){destroyed++;}};}}});
  load(context,['showTask','showStartPrompt','showRoundFinished','clearTrainingGraph']);
  context.showTask(family.make(()=>0,'fraction')); context.showTask(family.make(()=>.9,'integer'));
  assert.equal(mounted,2); assert.equal(destroyed,1);
  context.showRoundFinished('Koniec'); assert.equal(destroyed,2);
  context.showStartPrompt(); assert.equal(destroyed,2);
  const source=fs.readFileSync('static/training-graphs.js','utf8');
  assert(!/fetch\(|new Image|https?:/.test(source));
  assert.match(html,/training-graphs\.js\?v=20261125/);
});

test('resizing a mounted plot redraws it and disposing it removes every observer/listener', () => {
  const {canvas} = fakeCanvas(300);
  canvas.setAttribute=()=>{};
  let callback, disconnected=0, removed=0, redraws=0;
  const transform=canvas.getContext().setTransform;
  canvas.getContext().setTransform=(...args)=>{redraws++;transform(...args);};
  const root={document:{createElement:()=>canvas},devicePixelRatio:2,
    ResizeObserver:class {constructor(action){callback=action;}observe(){}disconnect(){disconnected++;}},
    addEventListener(type,action){assert.equal(type,'resize');this.listener=action;},
    removeEventListener(type,action){assert.equal(type,'resize');assert.equal(action,this.listener);removed++;}};
  vm.runInNewContext(fs.readFileSync('static/training-graphs.js','utf8'),{window:root});
  const plot=root.DSSpeedGraphs.mount({appendChild(){}},{numerator:1,denominator:3,intercept:-2});
  assert.equal(canvas.width,600); assert.equal(redraws,1);
  callback(); root.listener(); assert.equal(redraws,3);
  plot.destroy(); assert.equal(disconnected,1); assert.equal(removed,1);
});
