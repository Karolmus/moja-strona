(function(root,factory){
    const eraser=factory();
    if(typeof module==='object'&&module.exports)module.exports=eraser;else root.DSWhiteboardEraser=eraser;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function overlapping(value,erasers,order=0){
        return erasers.filter(entry=>{
            if(entry.order<order)return false;
            const e=entry.object,xs=e.points.filter((_,i)=>i%2===0),ys=e.points.filter((_,i)=>i%2===1),r=e.stroke/2;
            return e.x+Math.max(...xs)+r>=value.x&&e.x+Math.min(...xs)-r<=value.x+value.width
                &&e.y+Math.max(...ys)+r>=value.y&&e.y+Math.min(...ys)-r<=value.y+value.height;
        });
    }
    function coordinates(value,e){return e.points.map((p,i)=>p+(i%2?e.y-value.y:e.x-value.x));}
    function svg(value,erasers,order){
        const entries=overlapping(value,erasers,order);if(!entries.length)return '';
        const paths=entries.map(({object:e})=>`<polyline points="${coordinates(value,e).join(' ')}" fill="none" stroke="black" stroke-width="${e.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${value.width}" height="${value.height}" viewBox="0 0 ${value.width} ${value.height}"><rect width="100%" height="100%" fill="white"/>${paths}</svg>`;
    }
    function paint(context,value,entries){
        context.globalCompositeOperation='destination-out';context.lineCap='round';context.lineJoin='round';context.strokeStyle='#000';
        entries.forEach(({object:e})=>{
            const points=coordinates(value,e);context.lineWidth=e.stroke;context.beginPath();context.moveTo(points[0],points[1]);
            for(let i=2;i<points.length;i+=2)context.lineTo(points[i],points[i+1]);context.stroke();
        });
    }
    return {overlapping,svg,paint};
});
