const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const html = fs.readFileSync('trening.html', 'utf8');

function load(context, names){
  for(const name of names){
    const start = html.search(new RegExp(`(?:async )?function ${name}\\(`));
    assert(start >= 0, name);
    vm.runInContext(html.slice(start, html.indexOf('\n}', start) + 2), context);
  }
}

function element(){
  return {innerText:'', attrs:{}, children:[], writes:0,
    setAttribute(key, value){this.attrs[key] = value; this.writes++;},
    replaceChildren(){this.children = [];}, appendChild(node){this.children.push(node);}};
}

function setup(reduced = false){
  let now = 100000, serial = 0;
  const frames = new Map(), intervals = new Map();
  const context = vm.createContext({state:{roundSeconds:120, roundEndsAt:0, running:false,
    starting:false, finished:false, timerId:null, animationId:null, currentTask:null, correct:0,
    mistakes:0, streak:0, bestStreak:0, totalAnswerTime:0, seenTaskKeys:new Set(), bestScore:8},
    timeLeft:element(), timeDialFull:element(), timeDialSector:element(), timeDialHand:element(),
    timeDialTicks:element(), startButton:element(), resetButton:element(), problemStartPrompt:element(),
    correctCount:element(), mistakeCount:element(), streakCount:element(), averageTime:element(),
    accuracyValue:element(), summaryNote:element(), roundSummary:{hidden:true}, answerInput:element(),
    reducedTimerMotion:{matches:reduced}, lastClockSecond:-1,
    document:{createElementNS:()=>element()}, Date:{now:()=>now},
    requestAnimationFrame(fn){frames.set(++serial, fn); return serial;},
    cancelAnimationFrame(id){frames.delete(id);},
    setInterval(fn){intervals.set(++serial, fn); return serial;}, clearInterval(id){intervals.delete(id);},
    window:{}, loadTaskMemory(){}, loadBestScore(){}, loadProgress(){}, updateAnswerMode(){},
    updateTrainingScore(){context.railUpdates++;}, railUpdates:0,
    setStatus(){}, showStartPrompt(){}, showRoundFinished(){}, resolveTaskDifficulty:()=>1,
    nextTask(){context.state.currentTask = {answer:2};}, saveBestScore:()=>false,
    saves:0, saveSpeedTrainingResult(){context.saves++;}});
  context.startButton.innerText = 'clock-markup';
  load(context, ['initializeTimeDial','remainingRoundTime','updateTimeDial','animateTimeDial',
    'setRoundStartLabel','setTextIfChanged','updateStats','stopTimer','tick','startRound',
    'finishRound','resetRound','hideRoundSummary','renderRoundSummary']);
  context.advance = milliseconds => {now += milliseconds;};
  context.frames = frames;
  context.intervals = intervals;
  return context;
}

test('approved dashboard has a clock, dominant balance and three small secondary statistics without answer details', () => {
  const section = html.slice(html.indexOf('<div class="training-overview"'), html.indexOf('<div class="problem-card"'));
  for(const id of ['startButton','timeLeft','correctCount','mistakeCount','accuracyValue','streakCount','averageTime','resetButton']){
    assert(section.includes(`id="${id}"`), id);
  }
  assert(section.indexOf('training-clock"') < section.indexOf('training-balance"'));
  assert(section.indexOf('training-balance"') < section.indexOf('training-secondary-stats"'));
  assert(!/stats-grid|stat-card|time-progress|timeBar|data-filter|<details/.test(section));
  assert(!html.includes('summary-tile'), 'The end screen does not duplicate the statistics');
  assert.match(html, /role="timer" aria-live="off"/);
  assert.match(html, /grid-template-columns: 64px minmax\(100px, 1fr\) 96px/);
  assert.match(html, /\.training-clock-dial \{ display: block; width: 64px; height: 64px; \}/);
  assert(!html.includes('Liczenie'));
  for(const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(script[1]);
});

test('clock face has twelve ticks, exact full/empty states and a correctly positioned hand', () => {
  const context = setup();
  context.initializeTimeDial(); context.initializeTimeDial();
  assert.equal(context.timeDialTicks.children.length, 12);
  context.updateTimeDial(120);
  assert.equal(context.timeLeft.innerText, '02:00');
  assert.equal(context.timeDialFull.attrs.visibility, 'visible');
  assert.equal(context.timeDialSector.attrs.visibility, 'hidden');
  context.updateTimeDial(90);
  assert.equal(context.timeLeft.innerText, '01:30');
  assert(Math.abs(Number(context.timeDialHand.attrs.x2) - 9) < 1e-9);
  assert(Math.abs(Number(context.timeDialHand.attrs.y2) - 32) < 1e-9);
  assert.equal(context.timeDialSector.attrs.visibility, 'visible');
  for(const remaining of [0, -5, NaN, Infinity]){
    context.updateTimeDial(remaining);
    assert.equal(context.timeLeft.innerText, '00:00');
    assert.equal(context.timeDialFull.attrs.visibility, 'hidden');
    assert.equal(context.timeDialSector.attrs.visibility, 'hidden');
    assert(!context.timeDialSector.attrs.d.includes('NaN'));
  }
  context.state.roundSeconds = 0; context.updateTimeDial(0);
  assert(!context.timeDialSector.attrs.d.includes('NaN'));
});

test('warning thresholds are 20 and 10 seconds and accessibility text changes only with the displayed second', () => {
  const context = setup();
  for(const [remaining,tone] of [[21,'normal'],[20.1,'normal'],[20,'warning'],[10.1,'warning'],[10,'urgent'],[0,'urgent']]){
    context.updateTimeDial(remaining);
    assert.equal(context.startButton.attrs['data-tone'],tone);
  }
  context.updateTimeDial(91.5);
  const writes = context.timeLeft.writes;
  context.updateTimeDial(91.4);
  assert.equal(context.timeLeft.writes,writes);
  assert.equal(context.timeLeft.attrs['aria-label'],'Pozostały czas: 01:32');
});

test('smooth clock uses the real deadline and reduced motion advances the hand only once per second', () => {
  for(const reduced of [false,true]){
    const context = setup(reduced);
    context.state.running = true; context.state.roundEndsAt = 190500;
    context.updateTimeDial(context.remainingRoundTime());
    const initial = context.timeDialHand.attrs.x2;
    context.advance(100); context.animateTimeDial();
    assert.equal(context.timeDialHand.attrs.x2 === initial,reduced);
    context.advance(600); context.animateTimeDial();
    assert.notEqual(context.timeDialHand.attrs.x2,initial);
    context.advance(100000);
    assert.equal(context.remainingRoundTime(),0,'Background time is not lost by counting callbacks');
  }
});

test('statistics preserve scoring, compute accuracy, format decimal commas and reset without invalid averages', () => {
  const context = setup();
  Object.assign(context.state,{correct:12,mistakes:2,streak:5,totalAnswerTime:21.6});
  context.updateStats();
  assert.equal(context.correctCount.innerText,'12');
  assert.equal(context.mistakeCount.innerText,'2');
  assert.equal(context.streakCount.innerText,'5');
  assert.equal(context.accuracyValue.innerText,'86%');
  assert.equal(context.averageTime.innerText,'1,8 s');
  assert.equal(context.timeLeft.innerText,'02:00');
  assert.equal(context.railUpdates,1);
  context.resetRound();
  assert.equal(context.correctCount.innerText,'0');
  assert.equal(context.mistakeCount.innerText,'0');
  assert.equal(context.averageTime.innerText,'-');
  assert.equal(context.accuracyValue.innerText,'0%');
  assert.equal(context.state.bestScore,8,'Saved records are not erased by the compact interface');
});

test('start, restart, end and reset manage both timers, save once and never replace clock markup', async () => {
  const context = setup();
  await context.startRound();
  assert.equal(context.startButton.innerText,'clock-markup');
  assert.equal(context.startButton.attrs['aria-label'],'Nowa runda');
  assert.equal(context.timeLeft.innerText,'02:00');
  assert.equal(context.frames.size,1); assert.equal(context.intervals.size,1);
  context.advance(30000); context.tick();
  assert.equal(context.timeLeft.innerText,'01:30');
  await context.startRound();
  assert.equal(context.frames.size,1); assert.equal(context.intervals.size,1);
  context.advance(120001); context.tick(); context.tick(); context.finishRound();
  assert.equal(context.timeLeft.innerText,'00:00');
  assert.equal(context.state.finished,true);
  assert.equal(context.frames.size,0); assert.equal(context.intervals.size,0);
  assert.equal(context.saves,1);
  assert.equal(context.roundSummary.hidden,false);
  context.resetRound();
  assert.equal(context.timeLeft.innerText,'02:00');
  assert.equal(context.startButton.attrs['aria-label'],'Start rundy');
  assert.equal(context.startButton.innerText,'clock-markup');
  assert.equal(context.roundSummary.hidden,true);
  assert.equal(context.frames.size,0); assert.equal(context.intervals.size,0);
});
