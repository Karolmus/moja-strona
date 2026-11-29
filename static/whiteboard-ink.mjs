import {getStroke} from './lib/perfect-freehand/index.mjs';

export function sampleStroke(samples, limit = 900){
    if(samples.length <= limit) return samples.map(p=>p.slice());
    return Array.from({length:limit},(_,i)=>samples[Math.round(i*(samples.length-1)/(limit-1))].slice());
}

export function inkObject(samples, start, color, stroke, pressure = false){
    const reduced = sampleStroke(samples);
    if(reduced.length === 1) reduced.push(reduced[0].slice());
    const result = {type:'pen',x:start.x,y:start.y,color,stroke,smooth:true,
        points:reduced.flatMap(p=>p.slice(0,2).map(n=>Math.round(n*100)/100))};
    if(pressure){
        result.pressure = true;
        result.pressures = reduced.map(p=>Math.round(Math.max(.05,Math.min(1,p[2]??.5))*100)/100);
    }
    return result;
}

export function inkPath(value, finished = true){
    const samples = [];
    for(let i=0;i<value.points.length;i+=2) samples.push([value.points[i],value.points[i+1],value.pressures?.[i/2]??.5]);
    const outline = getStroke(samples,{size:value.stroke,streamline:.22,smoothing:.65,
        thinning:value.pressure ? .5 : .2,simulatePressure:!value.pressure,last:finished});
    if(outline.length < 3) return '';
    const n = v=>Math.round(v*100)/100;
    const last=outline.at(-1),first=outline[0];
    const path=['M',n((last[0]+first[0])/2),n((last[1]+first[1])/2),'Q'];
    outline.forEach((point,i)=>{
        const next=outline[(i+1)%outline.length];
        path.push(n(point[0]),n(point[1]),n((point[0]+next[0])/2),n((point[1]+next[1])/2));
    });
    return path.join(' ')+' Z';
}
