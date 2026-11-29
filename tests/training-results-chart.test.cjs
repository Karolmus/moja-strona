const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const html = fs.readFileSync('trening.html','utf8');

function setup(width=600){
  let chartWidth=width;
  const chart={innerHTML:'',getBoundingClientRect:()=>({width:chartWidth})};
  const context=vm.createContext({progressChart:chart,progressItems:[],progressChartWidth:0,progressRequestId:0,
    window:{getAuthToken:()=> 'preview-token'},URLSearchParams,
    progressParams:()=>new URLSearchParams({level:'mp',topic:'formulas-v1-linear_coefficients',round_seconds:'120',period:'week',limit:'12'})});
  for(const name of ['escapeHtml','renderProgressMessage','renderProgressChart','resizeProgressChart','initializeProgressChart','loadProgress']){
    const start=html.search(new RegExp(`(?:async )?function ${name}\\(`));
    assert(start>=0,name);
    vm.runInContext(html.slice(start,html.indexOf('\n}',start)+2),context);
  }
  context.chart=chart;
  context.width=value=>{chartWidth=value;};
  return context;
}
const records=values=>values.map(correct_count=>({correct_count}));
const marks=markup=>[...markup.matchAll(/<circle class="([^"]+)" cx="([^"]+)" cy="([^"]+)" r="([^"]+)">/g)]
  .map(([,className,x,y,r])=>({className,x:Number(x),y:Number(y),r:Number(r)}));

test('the chart has only axes, their labels and data marks, without heading, period, legend, grid or nested frames',()=>{
  const context=setup();context.renderProgressChart(records([2,5,3]));
  const markup=context.chart.innerHTML;
  assert.equal((markup.match(/class="progress-axis"/g)||[]).length,2);
  assert.equal((markup.match(/class="progress-label progress-axis-title"/g)||[]).length,2);
  assert(markup.includes('>Próba</text>') && markup.includes('>Poprawne odpowiedzi</text>'));
  assert(!/progress-grid|progress-legend|legend-dot|<div/.test(markup));
  assert(!html.includes('Postęp prób') && !html.includes('progressScope') && !html.includes('progress-scope'));
  assert(!/\.training-panel,\s*\.training-overview,\s*\.problem-card,\s*\.progress-panel/.test(html));
  assert.match(markup,/role="img" aria-label="Wyniki kolejnych prób: 2, 5, 3 poprawnych odpowiedzi"/);
});

test('connected results preserve order and exact values, with one clear latest point',()=>{
  const context=setup();context.renderProgressChart(records([2,5,3]));
  const dots=marks(context.chart.innerHTML);
  assert.equal(dots.length,3);
  assert(dots[0].x<dots[1].x && dots[1].x<dots[2].x);
  assert(dots[1].y<dots[2].y && dots[2].y<dots[0].y);
  const baseY=156,plotHeight=140,yMax=6;
  for(const [index,value] of [2,5,3].entries()) assert(Math.abs(dots[index].y-(baseY-value/yMax*plotHeight))<1e-9);
  assert.equal(dots.filter(dot=>dot.className.includes('progress-point-latest')).length,1);
  assert(dots.at(-1).className.includes('progress-point-latest'));
  const coordinates=context.chart.innerHTML.match(/<polyline class="progress-series" points="([^"]+)"/)[1].split(' ')
    .map(point=>point.split(',').map(Number));
  assert.deepEqual(coordinates,dots.map(dot=>[dot.x,dot.y]));
  assert.match(html,/\.progress-series\s*\{\s*fill: none;/);
  assert(!context.chart.innerHTML.includes('NaN') && !context.chart.innerHTML.includes('Infinity'));
});

test('single and zero results stay visible and do not create a fabricated trend',()=>{
  const context=setup();context.renderProgressChart(records([0]));
  let dots=marks(context.chart.innerHTML);
  assert.equal(dots.length,1);assert.equal(dots[0].x,315);assert.equal(dots[0].y,156);
  assert(!context.chart.innerHTML.includes('<polyline'));
  context.renderProgressChart(records([0,0,0]));dots=marks(context.chart.innerHTML);
  assert.equal(dots.length,3);assert(dots.every(dot=>dot.y===156));
  assert.equal(new Set(dots.map(dot=>dot.x)).size,3);
});

test('responsive geometry keeps readable axis type and declutters phone labels without losing results',()=>{
  for(const width of [275,390,600,760]){
    const context=setup(width);context.renderProgressChart(records(Array.from({length:12},(_,i)=>i*3)));
    const markup=context.chart.innerHTML,dots=marks(markup),height=width<420?180:200;
    assert(markup.includes(`viewBox="0 0 ${width} ${height}"`));
    assert.equal(dots.length,12);
    assert(dots.every(dot=>dot.x-dot.r>=0 && dot.x+dot.r<=width && dot.y-dot.r>=0 && dot.y+dot.r<=height));
    const xLabels=[...markup.matchAll(/<text class="progress-label" x="[^"]+" y="(?:154|174)" text-anchor="middle">(\d+)<\/text>/g)];
    assert.equal(xLabels.length,width<420?3:6);
    assert.equal(xLabels[0][1],'1');assert.equal(xLabels.at(-1)[1],'12');
  }
  assert.match(html,/\.progress-label\s*\{[^}]*font-size: 11px;/);
});

test('invalid data cannot make negative, missing or injected results appear as zero scores',()=>{
  const context=setup(275);
  context.renderProgressChart([{correct_count:null},{correct_count:''},{},{correct_count:-3},
    {correct_count:Infinity},{correct_count:'<img src=x onerror=alert(1)>'}]);
  assert.equal(marks(context.chart.innerHTML).length,0);
  assert(context.chart.innerHTML.includes('Brak wyników.'));
  assert(!context.chart.innerHTML.includes('<img'));
  context.renderProgressChart([{correct_count:'7'},{correct_count:0},{correct_count:1200}]);
  assert.equal(marks(context.chart.innerHTML).length,3);
  context.renderProgressMessage('<script>alert(1)</script>');
  assert(!context.chart.innerHTML.includes('<script>'));
  assert(context.chart.innerHTML.includes('&lt;script&gt;'));
  assert.equal(context.progressItems.length,0);
});

test('resize redraws the same saved data without requests and cannot resurrect a previous chart after an error',()=>{
  const context=setup();let callback,observed;
  context.window.ResizeObserver=class {constructor(fn){callback=fn;}observe(element){observed=element;}};
  context.initializeProgressChart();assert.equal(observed,context.chart);
  context.renderProgressChart(records([1,4,2]));
  context.width(275);callback();
  assert(context.chart.innerHTML.includes('viewBox="0 0 275 180"'));
  assert.equal(marks(context.chart.innerHTML).length,3);
  const unchanged=context.chart.innerHTML;callback();assert.equal(context.chart.innerHTML,unchanged);
  context.renderProgressMessage('Nie udało się wczytać wyników.');context.width(600);callback();
  assert(context.chart.innerHTML.includes('Nie udało się wczytać wyników.'));
  assert(!context.chart.innerHTML.includes('<svg'));
  const fallback=setup();let listener;
  fallback.window.addEventListener=(event,fn)=>{assert.equal(event,'resize');listener=fn;};
  fallback.initializeProgressChart();assert.equal(typeof listener,'function');
});

test('history requests keep their scope, ignore stale responses and retain short loading/error/empty states',async()=>{
  const context=setup(),requests=[];
  context.window.apiFetch=url=>new Promise(resolve=>requests.push({url,resolve}));
  const first=context.loadProgress(),second=context.loadProgress();
  assert(context.chart.innerHTML.includes('Ładowanie...'));
  const params=new URL(requests[0].url,'http://local.test').searchParams;
  assert.equal(params.get('topic'),'formulas-v1-linear_coefficients');
  assert.equal(params.get('period'),'week');assert.equal(params.get('limit'),'12');
  requests[1].resolve({history:records([7,8])});await second;
  requests[0].resolve({history:records([1,2,3])});await first;
  assert(context.chart.innerHTML.includes('7, 8 poprawnych odpowiedzi'));
  assert.equal(marks(context.chart.innerHTML).length,2);
  context.window.apiFetch=async()=>{throw Object.assign(new Error('failure'),{status:401});};
  await context.loadProgress();assert(context.chart.innerHTML.includes('Wyniki dostępne po zalogowaniu.'));
  assert.equal(context.progressItems.length,0);
  context.window.apiFetch=async()=>({history:[]});await context.loadProgress();
  assert(context.chart.innerHTML.includes('Brak wyników.'));
});

test('a pending history response cannot redisplay results after signing out',async()=>{
  const context=setup();let finish;
  context.window.apiFetch=()=>new Promise(resolve=>{finish=resolve;});
  const pending=context.loadProgress();
  context.window.getAuthToken=()=>'';await context.loadProgress();
  finish({history:records([7,8])});await pending;
  assert(context.chart.innerHTML.includes('Wyniki dostępne po zalogowaniu.'));
  assert(!context.chart.innerHTML.includes('<svg'));
});
