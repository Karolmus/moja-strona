(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardRemoteInk=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function measure(value){
        const lengths=[0];
        for(let i=2;i<value.points.length;i+=2)lengths.push(lengths.at(-1)+Math.hypot(value.points[i]-value.points[i-2],value.points[i+1]-value.points[i-1]));
        return lengths;
    }
    function prefix(value,lengths,distance){
        if(distance>=lengths.at(-1))return value;
        let end=1;while(end<lengths.length-1&&lengths[end]<distance)end++;
        const start=end-1,segment=lengths[end]-lengths[start],t=segment?Math.max(0,Math.min(1,(distance-lengths[start])/segment)):1;
        const points=value.points.slice(0,end*2);
        points.push(value.points[start*2]+(value.points[end*2]-value.points[start*2])*t,value.points[start*2+1]+(value.points[end*2+1]-value.points[start*2+1])*t);
        const result={...value,points};
        if(value.pressures){result.pressures=value.pressures.slice(0,end);result.pressures.push(value.pressures[start]+(value.pressures[end]-value.pressures[start])*t);}
        return result;
    }
    function create(value,at,duration=80){
        let target=value,lengths=measure(value),from=lengths[Math.max(0,lengths.length-8)],started=at,span=duration;
        function frame(now){
            const t=Math.max(0,Math.min(1,(now-started)/Math.max(1,span))),distance=from+(lengths.at(-1)-from)*t;
            return {value:prefix(target,lengths,distance),distance,done:t>=1||distance>=lengths.at(-1)};
        }
        return {frame,update(value,at,duration=80){
            const distance=frame(at).distance;target=value;lengths=measure(value);from=Math.min(distance,lengths.at(-1));started=at;span=duration;
        }};
    }
    function cadence(){
        let previous,average=80,jitter=0;
        return at=>{
            if(previous!==undefined){
                const gap=Math.max(0,at-previous);
                if(gap>450){average=80;jitter=0;}
                else {jitter=jitter*.75+Math.abs(gap-average)*.25;average=average*.8+gap*.2;}
            }
            previous=at;
            return Math.min(260,Math.max(160,average*1.3+jitter*2+40));
        };
    }
    function pointer(value,at){
        let from={x:value.x,y:value.y},target=from,started=at,duration=0;
        const timing=cadence();timing(at);
        function frame(now){
            const t=duration?Math.max(0,Math.min(1,(now-started)/duration)):1;
            return {x:from.x+(target.x-from.x)*t,y:from.y+(target.y-from.y)*t,done:t>=1};
        }
        return {frame,update(value,at){
            const current=frame(at);
            if(value.x===target.x&&value.y===target.y)return;
            from=current;target={x:value.x,y:value.y};started=at;duration=timing(at);
        }};
    }
    return {create,cadence,pointer};
});
