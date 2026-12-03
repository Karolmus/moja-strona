const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const geometry=require('../static/whiteboard-geometry.js');
const model=require('../static/whiteboard-model.js');
const ink=import('../static/whiteboard-ink.mjs');

test('new strokes use the third pen preset and legacy strokes keep the previous rendering',async()=>{
    const {inkObject,inkPath}=await ink,{getStroke}=await import('../static/lib/perfect-freehand/index.mjs');
    const samples=Array.from({length:45},(_,i)=>[i*3,Math.sin(i/6)*20,.2+i/70]);
    const path=outline=>{const n=v=>Math.round(v*100)/100,last=outline.at(-1),first=outline[0],parts=['M',n((last[0]+first[0])/2),n((last[1]+first[1])/2),'Q'];outline.forEach((point,i)=>{const next=outline[(i+1)%outline.length];parts.push(n(point[0]),n(point[1]),n((point[0]+next[0])/2),n((point[1]+next[1])/2));});return parts.join(' ')+' Z';};
    for(const pressure of [false,true]){
        const value=inkObject(samples,{x:0,y:0},'#202631',4,pressure);assert.equal(value.penStyle,'soft');
        const points=value.points.reduce((out,_v,i)=>{if(i%2===0)out.push([value.points[i],value.points[i+1],value.pressures?.[i/2]??.5]);return out;},[]);
        for(const finished of [false,true]){
            const base={size:4,streamline:.22,smoothing:.65,simulatePressure:!pressure,last:finished};
            assert.equal(inkPath(value,finished),path(getStroke(points,{...base,thinning:.45,start:{taper:5},end:{taper:9}})));
            const legacy={...value};delete legacy.penStyle;
            assert.equal(inkPath(legacy,finished),path(getStroke(points,{...base,thinning:pressure?.5:.2})));
            assert.notEqual(inkPath(value,finished),inkPath(legacy,finished));
        }
    }
});

test('smooth strokes produce closed curves for taps, curves and pressure samples',async()=>{
    const {inkObject,inkPath}=await ink;
    const shapes=[[[0,0,.5]],[[0,0,.2],[10,10,.4],[20,0,.8],[30,10,.4]],
        Array.from({length:100},(_,i)=>[i*2,Math.sin(i/8)*20,.5])];
    for(const samples of shapes){
        const value=inkObject(samples,{x:0,y:0},'#202631',4,true);
        const path=inkPath(value);
        assert.match(path,/^M .* (?:Q|a) .* Z$/);
        assert.doesNotMatch(path,/NaN|Infinity/);
        assert.equal(value.points.length/2,value.pressures.length);
        assert.equal(value.smooth,true);
    }
    const soft=inkObject([[0,0,.1],[40,0,.1]],{x:0,y:0},'#202631',8,true);
    const firm=inkObject([[0,0,1],[40,0,1]],{x:0,y:0},'#202631',8,true);
    assert.notEqual(inkPath(soft),inkPath(firm));
});
test('cursor geometry uses the actual smoothed tip without changing the original path',async()=>{
    const {inkObject,inkPath,inkGeometry}=await ink;
    for(const pressure of [false,true])for(const samples of [[[0,0,.5]],[[0,0,.2],[80,0,.9]],Array.from({length:30},(_,i)=>[i*10,Math.sin(i/5)*20,.2+i/50])]){
        const value=inkObject(samples,{x:0,y:0},'#202631',3,pressure),original=structuredClone(value);
        for(const finished of [false,true]){
            const geometry=inkGeometry(value,finished);assert.equal(geometry.path,inkPath(value,finished));
            assert.equal(geometry.tip.length,2);assert.ok(geometry.tip.every(Number.isFinite));
            if(finished&&samples.length>1)assert.deepEqual(geometry.tip,value.points.slice(-2));
        }
        assert.deepEqual(value,original);
    }
    const fast=inkObject([[0,0,.5],[40,0,.5],[80,0,.5],[120,0,.5]],{x:0,y:0},'#202631',3);
    assert.ok(inkGeometry(fast,false).tip[0]<120);
});
test('single clicks and tiny pen movements produce visible dots without tapering them away',async()=>{
    const {inkObject,inkGeometry}=await ink;
    for(const pressure of [false,true])for(const samples of [[[0,0,.5]],[[0,0,.5],[.2,.1,.5]]])for(const finished of [false,true]){
        const value=inkObject(samples,{x:0,y:0},'#202631',3,pressure),geometry=inkGeometry(value,finished);
        const numbers=geometry.path.match(/-?\d+(?:\.\d+)?/g).map(Number),xs=numbers.filter((_,i)=>i%2===0),ys=numbers.filter((_,i)=>i%2);
        assert.ok(Math.max(...xs)-Math.min(...xs)>1,geometry.path);assert.ok(Math.max(...ys)-Math.min(...ys)>1,geometry.path);
    }
});
test('click jitter with only two smoothed points keeps rounded full-width caps instead of an invisible tapered path',async()=>{
    const {inkObject,inkGeometry}=await ink;
    for(const pressure of [false,true])for(const stroke of [1,2,3,4,8,12])for(const distance of [1,1.5,2,3,4]){
        const value=inkObject([[0,0,.5],[distance,distance/2,.5]],{x:0,y:0},'#202631',stroke,pressure);
        const {path}=inkGeometry(value,true),numbers=path.match(/-?\d+(?:\.\d+)?/g).map(Number),ys=numbers.filter((_,i)=>i%2);
        assert.ok(Math.max(...ys)-Math.min(...ys)>=stroke*.5,`${stroke}, ${distance}: ${path}`);
    }
});
test('long strokes remain compact with exact endpoints and paired pressure',async()=>{
    const {sampleStroke,inkObject}=await ink;
    const samples=Array.from({length:6000},(_,i)=>[i/2,Math.sin(i/30)*20,(i%100)/100]);
    const reduced=sampleStroke(samples);
    assert.equal(reduced.length,900);
    assert.deepEqual(reduced[0],samples[0]);assert.deepEqual(reduced.at(-1),samples.at(-1));
    const payload=inkObject(samples,{x:0,y:0},'#202631',4,true);
    assert.ok(Buffer.byteLength(JSON.stringify(payload))<28000);
    assert.equal(payload.pressures.length,payload.points.length/2);
    assert.ok(payload.pressures.every(p=>p>=.05&&p<=1));
});
test('every mathematical diagram has finite normalized primitives',()=>{
    assert.equal(geometry.types.length,20+require('../static/whiteboard-chemistry.js').templates.length);
    for(const type of geometry.types){
        for(const [w,h] of [[1,1],[240,180],[400,400]]){
            const items=geometry.primitives(type,w,h);
            assert.ok(items.length,type);
            for(const item of items){
                assert.ok(['line','arrow','ellipse','text'].includes(item.kind));
                for(const [key,value] of Object.entries(item)){
                    if(typeof value==='number') assert.ok(Number.isFinite(value),`${type}: ${key}`);
                    if(Array.isArray(value))assert.ok(value.every(Number.isFinite));
                }
            }
        }
    }
    assert.deepEqual(geometry.primitives('unknown',200,100),[]);
    assert.ok(geometry.primitives('cube',200,200).some(p=>p.dash));
    assert.ok(geometry.primitives('axes',240,180).some(p=>p.text==='x'));
    assert.ok(geometry.primitives('axes',240,180).some(p=>p.text==='y'));
});
test('circles, cubes and spheres preserve equal bounding sides in all directions',()=>{
    for(const tool of ['circle','diagram:cube','diagram:sphere']){
        for(const end of [{x:100,y:70},{x:-100,y:40},{x:50,y:-120}]){
            const shape=model.shape(tool,{x:0,y:0},end,'#202631',2);
            assert.equal(shape.width,shape.height);
            assert.ok(shape.width>0);
        }
    }
    assert.equal(model.shape('diagram:cuboid',{x:0,y:0},{x:240,y:100},'#202631',2).height,100);
});

function sanitizer(){
    const source=fs.readFileSync(require.resolve('../static/whiteboard-math.js'),'utf8');
    const body=source.slice(source.indexOf('    function sanitize('),source.indexOf('    async function render('));
    return vm.runInNewContext(body+';sanitize',{Set,Number,Math,Error,
        XMLSerializer:class{serializeToString(svg){return JSON.stringify(Object.fromEntries(svg.attrs));}}});
}
function node(tag,attrs={}){
    return {localName:tag,attrs:new Map(Object.entries(attrs)),
        get attributes(){return [...this.attrs].map(([name,value])=>({name,value}));},
        getAttribute(name){return this.attrs.get(name)??null;},setAttribute(name,value){this.attrs.set(name,value);},
        removeAttribute(name){this.attrs.delete(name);}};
}
function svg(children=[]){
    return Object.assign(node('svg',{viewBox:'0 -500 3000 1000'}),{querySelector(){return null;},querySelectorAll(){return children;}});
}
test('formula SVG sanitation removes event handlers and rejects links and active markup',()=>{
    const sanitize=sanitizer();
    const path=node('path',{d:'M0 0 L10 10',onload:'alert(1)',style:'background:url(https://bad.test)'});
    const result=sanitize(svg([path]),'#202631',32);
    assert.equal(result.width,96);assert.equal(result.height,32);
    assert.equal(path.getAttribute('onload'),null);assert.equal(path.getAttribute('style'),null);
    for(const child of [node('script'),node('foreignObject'),node('a'),node('use',{href:'https://bad.test/a'}),node('path',{fill:'url(https://bad.test)'})]){
        assert.throws(()=>sanitize(svg([child]),'#202631',32));
    }
    const error=svg();error.querySelector=()=>({});assert.throws(()=>sanitize(error,'#202631',32));
});
test('formula validation rejects oversized or invalid input before loading the engine',async()=>{
    const source=fs.readFileSync(require.resolve('../static/whiteboard-math.js'),'utf8');
    const window={};vm.runInNewContext(source,{window,Promise,Number,Error});
    for(const args of [[''],['x'.repeat(1201)],['x',NaN],['x',2],['x',32,'url(x)'],[null]]){
        await assert.rejects(window.DSWhiteboardMath.render(...args));
    }
});
test('drawing samples are coalesced and rendered per animation frame without a new server service',()=>{
    const source=fs.readFileSync(require.resolve('../static/whiteboard.js'),'utf8');
    assert.match(source,/getCoalescedEvents/);
    assert.match(source,/requestAnimationFrame\(renderDraft\)/);
    assert.match(source,/cancelAnimationFrame\(draftFrame\)/);
    assert.match(source,/pointerType==='pen'/);
    assert.match(source,/Ink\.inkPath\(value,false\)/);
    assert.match(source,/mediaFor\(value\)/);
    const math=fs.readFileSync(require.resolve('../static/whiteboard-math.js'),'utf8');
    assert.match(math,/fontCache:'none'/);
    assert.match(math,/\['autoload','require'/);
    assert.doesNotMatch(math,/cdnjs|unpkg|jsdelivr/);
});
