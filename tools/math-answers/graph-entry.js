import {
  create, parseDependencies, addDependencies, subtractDependencies,
  multiplyDependencies, divideDependencies, powDependencies, unaryMinusDependencies,
  unaryPlusDependencies, sqrtDependencies, cbrtDependencies, absDependencies,
  sinDependencies, cosDependencies, tanDependencies, cotDependencies, logDependencies, log10Dependencies,
  expDependencies, piDependencies, eDependencies
} from 'mathjs/number';

const math = create({parseDependencies, addDependencies, subtractDependencies,
  multiplyDependencies, divideDependencies, powDependencies, unaryMinusDependencies,
  unaryPlusDependencies, sqrtDependencies, cbrtDependencies, absDependencies,
  sinDependencies, cosDependencies, tanDependencies, cotDependencies, logDependencies, log10Dependencies,
  expDependencies, piDependencies, eDependencies});
const functions={sqrt:[1],cbrt:[1],abs:[1],sin:[1],cos:[1],tan:[1],cot:[1],log:[1,2],log10:[1],exp:[1]};
const operators=new Set(['+','-','*','/','^']);

function latexInput(value){
  let text=value.replace(/^\$([\s\S]*)\$$/,'$1').replace(/\\(?:left|right)\b/g,'')
    .replace(/\\(?:lvert|rvert|vert)\b/g,'|').replace(/\\(?:cdot|times)\b/g,'*').replace(/\\div\b/g,'/')
    .replace(/\\pi\b/g,'pi').replace(/\\[,;!:]/g,'').replace(/\\(?:sin|cos|tan|cot|ctg|tg|ln|log|exp)\b/g,match=>match.slice(1));
  let i=0;
  const group=()=>{
    while(/\s/.test(text[i]||'')&&i<text.length)i++;
    if(text[i++]!=='{')throw new Error('Sprawdź nawiasy we wzorze.');
    let result='',depth=1;
    while(i<text.length&&depth){const ch=text[i++];if(ch==='{')depth++;if(ch==='}')depth--;if(depth)result+=ch;}
    if(depth)throw new Error('Sprawdź nawiasy we wzorze.');return latexInput(result);
  };
  let result='';
  while(i<text.length){
    if(text.startsWith('\\frac',i)){i+=5;const a=group(),b=group();result+=`((${a})/(${b}))`;}
    else if(text.startsWith('\\sqrt',i)){i+=5;let root='sqrt';if(text.startsWith('[3]',i)){i+=3;root='cbrt';}result+=`${root}(${group()})`;}
    else if(text.startsWith('\\operatorname',i)){i+=13;const parsed=group(),name=parsed==='ctg'?'cot':parsed;if(!Object.hasOwn(functions,name))throw new Error('Nieobsługiwana funkcja.');result+=name;}
    else if(text[i]==='{')result+=`(${group()})`;
    else if(text[i]==='}'||text[i]==='\\')throw new Error('Sprawdź wzór funkcji.');
    else result+=text[i++];
  }
  return result;
}

function absoluteBars(text){
  let result='',open=0,expectValue=true;
  for(const ch of text){
    if(ch==='|'){
      if(expectValue||!open){result+='abs(';open++;expectValue=true;}
      else {result+=')';open--;expectValue=false;}
    }else {result+=ch;if(!/\s/.test(ch))expectValue=/[+*/^(,;=-]/.test(ch);}
  }
  if(open)throw new Error('Domknij wartość bezwzględną.');return result;
}

function affine(node){
  if(node.isParenthesisNode)return affine(node.content);
  if(node.isConstantNode)return [0,Number(node.value)];
  if(node.isSymbolNode)return node.name==='x'?[1,0]:node.name==='pi'?[0,Math.PI]:node.name==='e'?[0,Math.E]:null;
  if(!node.isOperatorNode)return null;
  const parts=node.args.map(affine);if(parts.some(p=>!p))return null;
  const [a,b]=parts;
  if(node.op==='+')return b?[a[0]+b[0],a[1]+b[1]]:a;
  if(node.op==='-')return b?[a[0]-b[0],a[1]-b[1]]:[-a[0],-a[1]];
  if(node.op==='*'&&(!a[0]||!b[0]))return [a[0]*b[1]+b[0]*a[1],a[1]*b[1]];
  if(node.op==='/'&&!b[0]&&b[1])return [a[0]/b[1],a[1]/b[1]];
  return null;
}

export function normalize(value){
  let raw=String(value).trim();if(!raw||raw.length>200)throw new Error('Sprawdź wzór funkcji.');
  const text=absoluteBars(latexInput(raw)).replace(/^(?:[a-z]\s*\(\s*x\s*\)|y)\s*=\s*/i,'')
    .replace(/[−–]/g,'-').replace(/[×·]/g,'*').replace(/²/g,'^2').replace(/³/g,'^3')
    .replace(/(\d),(?=\d)/g,'$1.').replace(/;/g,',').replace(/\bln\b/g,'log').replace(/\btg\b/g,'tan').replace(/\bctg\b/g,'cot')
    .replace(/√/g,'sqrt').replace(/∛/g,'cbrt').replace(/π/g,'pi').replace(/\bx\s*\(/g,'x*(');
  if(!text||text.length>200)throw new Error('Sprawdź wzór funkcji.');
  return text;
}

export function compile(value,definitions={},ownName=null,stack=[],context={memo:new Map(),remaining:64}){
  if(stack.length>16||ownName&&stack.includes(ownName))throw new Error('Cykliczna definicja funkcji.');
  if(ownName&&context.memo.has(ownName))return context.memo.get(ownName);
  if(--context.remaining<0)throw new Error('Zbyt wiele zależności funkcji.');
  if(ownName)stack=[...stack,ownName];
  const expression=normalize(value),root=math.parse(expression);let count=0;
  const tangents=[],calls=[];
  const references=new Set();
  function visit(node,depth=0){
    if(++count>80||depth>16)throw new Error('Wzór jest zbyt złożony.');
    if(node.isConstantNode&&typeof node.value==='number'&&Number.isFinite(node.value))return;
    if(node.isSymbolNode&&['x','pi','e'].includes(node.name))return;
    if(node.isParenthesisNode)return visit(node.content,depth+1);
    if(node.isOperatorNode&&operators.has(node.op)){node.args.forEach(arg=>visit(arg,depth+1));return;}
    if(node.isFunctionNode&&Object.hasOwn(functions,node.name)&&functions[node.name].includes(node.args.length)){
      if(node.name==='tan'||node.name==='cot'){const arg=affine(node.args[0]);if(arg&&arg[0])tangents.push(node.name==='cot'?[arg[0],arg[1]+Math.PI/2]:arg);}
      node.args.forEach(arg=>visit(arg,depth+1));return;
    }
    if(node.isFunctionNode&&/^[a-df-wyz]$/.test(node.name)&&Object.hasOwn(definitions,node.name)&&node.args.length===1){
      references.add(node.name);calls.push([node.name,affine(node.args[0])]);visit(node.args[0],depth+1);return;
    }
    throw new Error('Sprawdź wzór funkcji.');
  }
  visit(root);const dependencies={};
  for(const name of references){
    dependencies[name]=compile(definitions[name],definitions,name,stack,context);
  }
  for(const [name,arg] of calls)if(arg)for(const [a,b] of dependencies[name].tangents)tangents.push([a*arg[0],a*arg[1]+b]);
  const compiled=root.compile();
  const result={expression,tex:root.toTex({parenthesis:'auto',implicit:'hide'}).replace(/\\cot\b/g,'\\operatorname{ctg}'),tangents,at(x,budget={remaining:128}){
    if(--budget.remaining<0)return NaN;
    const scope={};
    for(const [name,referenced] of Object.entries(dependencies))scope[name]=arg=>referenced.at(arg,budget);
    try{const y=compiled.evaluate({...scope,x});return typeof y==='number'&&Number.isFinite(y)?y:NaN;}
    catch{return NaN;}
  }};
  if(ownName)context.memo.set(ownName,result);return result;
}

export function asymptotes(compiled,width,xStep=1){
  const result=[],extent=width*xStep/56;
  if(!Number.isFinite(extent)||extent<=0)return result;
  for(const [a,b] of compiled.tangents||[]){
    const low=Math.min(-extent*a+b,extent*a+b),high=Math.max(-extent*a+b,extent*a+b);
    const first=Math.ceil((low-Math.PI/2)/Math.PI),last=Math.floor((high-Math.PI/2)/Math.PI);
    if(last-first>128)continue;
    for(let k=first;k<=last;k++){
      const x=(Math.PI/2+k*Math.PI-b)/a,pixel=width/2+x*28/xStep;
      const epsilon=Math.min(.0001,Math.PI/Math.abs(a)*.0001);
      const samples=[epsilon,epsilon/16,epsilon/256].map(delta=>compiled.at(x+delta));
      if(!samples.every(Number.isFinite)||Math.abs(samples[2]-samples[1])<=4*Math.abs(samples[1]-samples[0]))continue;
      if(pixel>0&&pixel<width&&!result.some(p=>Math.abs(p-pixel)<.01))result.push(pixel);
    }
  }
  return result.sort((a,b)=>a-b);
}

export function curve(compiled,width,height,xStep=1,yStep=1){
  if(![width,height,xStep,yStep].every(n=>Number.isFinite(n)&&n>0))return [];
  const segments=[],count=Math.min(2048,Math.max(128,Math.ceil(width/1.5)));
  const point=pixel=>({x:pixel,y:height/2-compiled.at((pixel-width/2)*xStep/28)*28/yStep});
  let previous=point(0),points=[];
  const flush=()=>{if(points.length>=4)segments.push(points);points=[];};
  const push=p=>points.push(p.x,Math.max(-1e6,Math.min(1e6,p.y)));
  for(let i=1;i<=count;i++){
    const next=point(i*width/count),mid=point((previous.x+next.x)/2);
    const discontinuity=!Number.isFinite(previous.y)||!Number.isFinite(next.y)||!Number.isFinite(mid.y)
      ||Math.abs(next.y-previous.y)>height/2&&Math.abs(mid.y-(previous.y+next.y)/2)>height/4;
    if(discontinuity)flush();
    else if(Math.max(previous.y,next.y)<0||Math.min(previous.y,next.y)>height)flush();
    else{if(!points.length)push(previous);push(next);}
    previous=next;
  }
  flush();return segments;
}
