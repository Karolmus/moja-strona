import {getStrokePoints,getStrokeOutlinePoints} from './lib/perfect-freehand/index.mjs';

export function sampleStroke(samples, limit = 900){
    if(samples.length <= limit) return samples.map(p=>p.slice());
    return Array.from({length:limit},(_,i)=>samples[Math.round(i*(samples.length-1)/(limit-1))].slice());
}

export function inkObject(samples, start, color, stroke, pressure = false){
    const reduced = sampleStroke(samples);
    if(reduced.length === 1) reduced.push(reduced[0].slice());
    const result = {type:'pen',x:start.x,y:start.y,color,stroke,smooth:true,penStyle:'soft',
        points:reduced.flatMap(p=>p.slice(0,2).map(n=>Math.round(n*100)/100))};
    if(pressure){
        result.pressure = true;
        result.pressures = reduced.map(p=>Math.round(Math.max(.05,Math.min(1,p[2]??.5))*100)/100);
    }
    return result;
}

export function inkPath(value, finished = true){
    return inkGeometry(value,finished).path;
}

export function inkGeometry(value, finished = true){
    const samples = [];
    for(let i=0;i<value.points.length;i+=2) samples.push([value.points[i],value.points[i+1],value.pressures?.[i/2]??.5]);
    if(samples.length&&samples.every(point=>Math.hypot(point[0]-samples[0][0],point[1]-samples[0][1])<=Math.max(.5,value.stroke*.35))){
        const [x,y]=samples[0],r=Math.max(.5,value.stroke/2),n=value=>Math.round(value*100)/100;
        return {path:`M ${n(x-r)} ${n(y)} a ${n(r)} ${n(r)} 0 1 0 ${n(2*r)} 0 a ${n(r)} ${n(r)} 0 1 0 ${n(-2*r)} 0 Z`,tip:[x,y]};
    }
    // Keep pressure on the intermediate points that the library adds to very short strokes.
    if(value.pressure&&samples.length===2){
        const [a,b]=samples;
        samples.splice(1,0,...[.25,.5,.75].map(t=>a.map((value,axis)=>value+(b[axis]-value)*t)));
    }
    const style=value.penStyle==='soft'?{thinning:.45,start:{taper:5},end:{taper:9}}:{thinning:value.pressure ? .5 : .2};
    const options={size:value.stroke,streamline:.22,smoothing:.65,
        ...style,simulatePressure:!value.pressure,last:finished};
    const strokePoints=getStrokePoints(samples,options),tip=strokePoints.at(-1)?.point||[0,0];
    const length=samples.reduce((sum,point,i)=>sum+(i?Math.hypot(point[0]-samples[i-1][0],point[1]-samples[i-1][1]):0),0);
    if(strokePoints.length<3||length<=Math.max(1,value.stroke,(style.start?.taper||0)+(style.end?.taper||0))){
        options.start={cap:true};options.end={cap:true};
    }
    const outline=getStrokeOutlinePoints(strokePoints,options);
    if(outline.length < 3) return {path:'',tip};
    const n = v=>Math.round(v*100)/100;
    const last=outline.at(-1),first=outline[0];
    const path=['M',n((last[0]+first[0])/2),n((last[1]+first[1])/2),'Q'];
    outline.forEach((point,i)=>{
        const next=outline[(i+1)%outline.length];
        path.push(n(point[0]),n(point[1]),n((point[0]+next[0])/2),n((point[1]+next[1])/2));
    });
    return {path:path.join(' ')+' Z',tip};
}
