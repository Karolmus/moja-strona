const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const bank = require('../static/training-tasks.js');
const graphs = require('../static/training-graphs.js');
const katex = require('../static/lib/katex/katex.min.js');
const html = fs.readFileSync('trening.html','utf8');
const quadratic = bank.generators.find(item => item.id === 'mp-quadratic-parameters');
const family = id => bank.generators.find(item => item.id === id);

function seeded(seed = 49215){
  return () => {seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/2**32;};
}
function load(context,names){
  for(const name of names){
    const start = html.search(new RegExp(`(?:async )?function ${name}\\(`));
    assert(start >= 0,name);
    vm.runInContext(html.slice(start,html.indexOf('\n}',start)+2),context);
  }
}
function context(){
  const ctx = vm.createContext({state:{level:'mp',topic:'quadratic_parameters',reviewTopic:''},
    GENERATORS:bank.generators,choice:items=>items[0],URLSearchParams,
    window:{location:{search:''}},canSelectTrainingLevel:()=>false});
  const start = html.indexOf('const LEVELS =');
  vm.runInContext(html.slice(start,html.indexOf('\n};',start)+3),ctx);
  load(ctx,['enabledTrainingLessons','defaultTrainingTopic','requestedTrainingLesson','generatorPool','normalizeAnswer','isCorrectAnswer']);
  return ctx;
}

test('all seven quadratic parameters are uniquely determined from readable plots, with signed/fractional a and double roots', () => {
  assert.deepEqual(quadratic.variants,['a','p','q','x1','x2','b','c']);
  const random = seeded(), seen = new Set();
  let up=false,down=false,fraction=false,double=false,zeroIntercept=false;
  for(const variant of quadratic.variants) for(const rng of [()=>0,()=>.999999,...Array(500).fill(random)]){
    const item = quadratic.make(rng,variant), {a,p,q} = item.graph;
    const y = x => a*(x-p)**2+q;
    const b = (y(1)-y(-1))/2, c=y(0), discriminant=b*b-4*a*c;
    const roots = [(-b-Math.sqrt(discriminant))/(2*a),(-b+Math.sqrt(discriminant))/(2*a)].sort((x,y)=>x-y);
    const expected = {a:(y(1)-2*y(0)+y(-1))/2,p:-b/(2*a),q:y(-b/(2*a)),x1:roots[0],x2:roots[1],b,c};
    assert(Math.abs(item.answer-expected[variant])<1e-9);
    assert.equal(item.graph.type,'quadratic');
    assert(Math.abs(q)<=6 && Math.abs(c)<=6);
    assert(roots.every(x=>Number.isInteger(x) && Math.abs(x)<=6));
    const geometry=graphs.quadraticGeometry(item.graph);
    assert.equal(geometry.curve.length,257);
    for(const [x,value] of geometry.curve) assert(Math.abs(value-y(x))<1e-10);
    assert.deepEqual(geometry.points,[[p,q],[p+1,y(p+1)]]);
    assert(geometry.points.every(([x,value])=>Math.abs(x)<8 && Math.abs(value)<8));
    katex.renderToString(item.tex,{throwOnError:true,strict:'error',trust:false});
    if(variant==='x1' || variant==='x2'){
      assert(item.tex.includes('x_1\\le x_2'));
      assert.equal(item.instruction,'Wyznacz miejsce zerowe.');
    }
    up ||= a>0; down ||= a<0; fraction ||= !Number.isInteger(a);
    double ||= roots[0]===roots[1]; zeroIntercept ||= c===0;
    seen.add(JSON.stringify(item.graph));
  }
  assert(up && down && fraction && double && zeroIntercept);
  assert(seen.size>=100);
  for(const graph of [{a:0,p:0,q:1},{a:Infinity,p:0,q:1},{a:1,p:8,q:1},{a:1,p:1,q:NaN}]){
    assert.throws(()=>graphs.quadraticGeometry(graph));
  }
});

test('quadratic canvas keeps the existing square exam style, smooth curve, visible points and sharp backing', () => {
  for(const width of [220,281,400]) for(const ratio of [1,2,3]){
    const paths=[],fills=[],labels=[];let points=[];
    const ctx={setTransform(){},fillRect(){},save(){},restore(){},rect(){},clip(){},
      beginPath(){points=[];},moveTo(x,y){points.push([x,y]);},lineTo(x,y){points.push([x,y]);},
      closePath(){},arc(x,y,r){points.push([x,y,r]);},
      stroke(){paths.push({points:[...points],color:this.strokeStyle,width:this.lineWidth});},
      fill(){fills.push({points:[...points],color:this.fillStyle});},
      fillText(text,x,y){labels.push({text,x,y,font:this.font});}};
    const canvas={getBoundingClientRect:()=>({width}),getContext:()=>ctx};
    graphs.draw(canvas,{type:'quadratic',a:-.5,p:2,q:2},ratio);
    assert.equal(canvas.width,Math.round(width*ratio));assert.equal(canvas.height,canvas.width);
    const curve=paths.filter(path=>path.color==='#702fa0' && path.width===1.5);
    assert.equal(curve.length,1);assert.equal(curve[0].points.length,257);
    assert.equal(fills.filter(mark=>mark.color==='#702fa0' && mark.points[0]?.length===3).length,2);
    assert.equal(paths.filter(path=>path.color==='#bbbbbb').length,30);
    assert.equal(fills.filter(mark=>mark.color==='black' && mark.points.length===3).length,2);
    assert(labels.every(label=>/Arial/.test(label.font)));
    assert(labels.every(label=>label.x>=0 && label.x<=width && label.y>=0 && label.y<=width));
  }
});

test('nth terms use both initial and other known terms, include fractions/signs, and keep arithmetic short', () => {
  const random=seeded(9381);let fractional=false,negative=false,later=false,earlier=false;
  for(const id of ['mp-arithmetic','mp-geometric']) for(const variant of family(id).variants){
    for(const rng of [()=>0,()=>.999999,...Array(500).fill(random)]){
      const item=family(id).make(rng,variant),p=item.parameters;
      const expected=id==='mp-arithmetic' ? p.known+(p.n-p.index)*p.difference : p.known*p.ratio**(p.n-p.index);
      assert(Math.abs(item.answer-expected)<1e-9);
      assert(p.n>0 && p.index>0 && p.n!==p.index);
      assert(Math.abs(item.answer)<=120);
      assert(!item.tex.includes('NaN') && !item.tex.includes('+-'));
      katex.renderToString(item.tex,{throwOnError:true,strict:'error',trust:false});
      fractional ||= !Number.isInteger(p.difference ?? p.ratio);
      negative ||= item.answer<0;later ||= p.n>p.index;earlier ||= p.n<p.index;
    }
  }
  assert(fractional && negative && later && earlier);
});

test('middle term identities work for every missing position and evenly spaced positive indices', () => {
  const random=seeded(8251);const positions=new Set();
  for(const id of ['mp-arithmetic-middle','mp-geometric-middle']) for(const variant of family(id).variants){
    for(const rng of [()=>0,()=>.999999,...Array(500).fill(random)]){
      const item=family(id).make(rng,variant),p=item.parameters;
      assert(p.n-p.step>=1 && p.step>=1);
      assert([p.n-p.step,p.n,p.n+p.step].includes(p.target));
      const expected=id==='mp-arithmetic-middle'
        ? p.target===p.n ? (p.left+p.right)/2 : p.target<p.n ? 2*p.middle-p.right : 2*p.middle-p.left
        : p.target===p.n ? (item.instruction.includes('ujemne')?-1:1)*Math.sqrt(p.left*p.right)
          : p.middle**2/(p.target<p.n?p.right:p.left);
      assert(Math.abs(item.answer-expected)<1e-9);
      if(id==='mp-geometric-middle'){
        assert(p.left*p.right>0);
        assert.equal(p.middle<0,item.instruction.includes('ujemne'));
        assert.equal(p.middle>0,item.instruction.includes('dodatnie'));
      }
      assert(item.tex.includes(`a_{${p.target}}=\\boxed`));
      assert(Math.abs(item.answer)<=120);
      katex.renderToString(item.tex,{throwOnError:true,strict:'error',trust:false});
      positions.add(Math.sign(p.target-p.n));
    }
  }
  assert.deepEqual([...positions].sort(),[-1,0,1]);
});

test('selected MP practice is enabled while suspended groups and direct URLs cannot generate archived tasks', () => {
  const ctx=context();
  assert.deepEqual(Array.from(ctx.enabledTrainingLessons(),item=>item.id),['linear_coefficients','quadratic_parameters','sequence_terms',
    'powers','roots','logarithms','square_identities','difference_squares']);
  assert.equal(ctx.defaultTrainingTopic(),'linear_coefficients');
  assert.deepEqual(Array.from(ctx.generatorPool(),item=>item.id),['mp-quadratic-parameters']);
  ctx.state.topic='sequence_terms';
  assert.deepEqual(Array.from(ctx.generatorPool(),item=>item.id),['mp-arithmetic','mp-geometric','mp-arithmetic-middle','mp-geometric-middle']);
  for(const [topic,ids] of [
    ['powers',['mp-powers','mp-power-quotient']],['roots',['mp-root']],['logarithms',['mp-log-product']],
    ['square_identities',['mp-square']],['difference_squares',['mp-difference-squares']]]){
    ctx.state.topic=topic;
    assert.deepEqual(Array.from(ctx.generatorPool(),item=>item.id),ids,topic);
    ctx.window.location.search=`?lesson=${topic}`;
    assert.equal(ctx.requestedTrainingLesson(),topic);
  }
  const activeIds=new Set(ctx.enabledTrainingLessons().flatMap(lesson=>{
    ctx.state.topic=lesson.id;
    return Array.from(ctx.generatorPool(),item=>item.id);
  }));
  for(const id of ['mp-log-power','mp-function-value','mp-percent-change','mp-slope','mp-zero','mp-delta','mp-viete','mp-sum']){
    assert(!activeIds.has(id),id+' remains suspended');
  }
  for(const id of ['all','lesson_1','lesson_2','lesson_3','lesson_6','lesson_7','lesson_8','formula_quadratic','formula_sequences','formula_geometry','formula_trig','formula_probability']){
    ctx.state.topic=id;assert.equal(ctx.generatorPool().length,0,id);
    ctx.window.location.search=`?lesson=${id}`;assert.equal(ctx.requestedTrainingLesson(),'');
  }
  for(const id of ['mp-function-value','mp-slope','mp-zero','mp-delta','mp-viete','mp-sum']) assert(family(id),id+' retained');
  ctx.window.location.search='?lesson=quadratic_parameters';assert.equal(ctx.requestedTrainingLesson(),'quadratic_parameters');
  for(const level of ['eo','mr']) assert(ctx.enabledTrainingLessons(level).length>3);
});

test('new questions use existing flexible numeric answers and reject malformed or incorrect values', () => {
  const ctx=context();
  for(const value of ['1/2','2/4','0,5','0.5']) assert(ctx.isCorrectAnswer(ctx.normalizeAnswer(value),.5));
  for(const value of ['-3/2','−1,5','-1.5','-6/4']) assert(ctx.isCorrectAnswer(ctx.normalizeAnswer(value),-1.5));
  for(const value of ['','1/0','NaN','Infinity','alert(1)']) assert.equal(ctx.normalizeAnswer(value),null);
  assert(!ctx.isCorrectAnswer(ctx.normalizeAnswer('1.5'),-1.5));
  ctx.DSSpeedTasks=bank;
  Object.assign(ctx.state,{difficulty:'mixed',roundSeconds:120});
  load(ctx,['trainingScopeTopic','trainingResultTopic','taskMemoryKey','bestScoreId']);
  const graphScope=ctx.trainingResultTopic(),graphRecord=ctx.bestScoreId(),graphMemory=ctx.taskMemoryKey();
  assert.equal(graphScope,'formulas-v1-quadratic_parameters');
  ctx.state.topic='formula_quadratic';
  assert.equal(ctx.trainingResultTopic(),'formulas-v1-formula_quadratic');
  assert.notEqual(graphRecord,ctx.bestScoreId());
  assert.notEqual(graphMemory,ctx.taskMemoryKey());
  ctx.state.topic='sequence_terms';
  assert.equal(ctx.trainingResultTopic(),'formulas-v1-sequence_terms');
  assert(!/localStorage\.removeItem\([^)]*Best/.test(html));
});

test('active MP prompts are short commands while necessary sign conditions remain explicit', () => {
  const ctx=context();
  const active=new Set();
  for(const lesson of ctx.enabledTrainingLessons()){
    ctx.state.topic=lesson.id;
    for(const generator of ctx.generatorPool()) active.add(generator.id);
  }
  for(const id of active) for(const variant of family(id).variants) for(const rng of [()=>0,()=>.5,()=>.999999]){
    const item=family(id).make(rng,variant);
    assert.match(item.instruction,/^(Wyznacz|Oblicz)\b/,id);
    assert(item.instruction.trim().split(/\s+/).length<=6,item.instruction);
    assert(!/na podstawie|z wykresu|wskazany|brakujący wyraz/i.test(item.instruction));
    if(id==='mp-geometric-middle') assert.equal(item.instruction.includes('ujemne'),item.parameters.middle<0);
    if(id==='mp-powers' && ['common-exponent','common-quotient'].includes(variant)){
      assert(item.instruction.includes('dodatnią'),'Even powers must not leave the base sign ambiguous');
    }
  }
  assert.equal(family('eo-powers').make(()=>.5,'product').instruction,'Uzupełnij wykładnik potęgi.');
});
