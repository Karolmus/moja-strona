(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardPointer=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function clip(from,to,rect){
        const inside=to.x>=rect.left&&to.x<=rect.right&&to.y>=rect.top&&to.y<=rect.bottom;
        if(inside)return {point:to,exited:false};
        const dx=to.x-from.x,dy=to.y-from.y;let t=1;
        if(to.x<rect.left&&dx<0)t=Math.min(t,(rect.left-from.x)/dx);
        if(to.x>rect.right&&dx>0)t=Math.min(t,(rect.right-from.x)/dx);
        if(to.y<rect.top&&dy<0)t=Math.min(t,(rect.top-from.y)/dy);
        if(to.y>rect.bottom&&dy>0)t=Math.min(t,(rect.bottom-from.y)/dy);
        t=Math.max(0,Math.min(1,t));
        return {point:{x:from.x+t*dx,y:from.y+t*dy},exited:true};
    }
    function create(now=()=>performance.now()){
        let owner=null;
        return {
            sample(event,active){
                if(active?.pointerId!==undefined&&event.pointerId!==active.pointerId)return null;
                const time=now(),type=event.pointerType||'mouse';
                if(owner?.type==='pen'&&type!=='pen'&&time-owner.at<500&&event.type!=='pointerdown')return null;
                if(type==='touch'&&owner?.type==='pen'&&time-owner.at<500)return null;
                const samples=event.getCoalescedEvents?.(),last=samples?.at(-1);
                const sample=last&&last.timeStamp>=event.timeStamp?last:event;
                if(!Number.isFinite(sample.clientX)||!Number.isFinite(sample.clientY))return null;
                const stamp=sample.timeStamp||event.timeStamp||0;
                if(owner?.id===event.pointerId&&stamp<owner.stamp)return null;
                owner={id:event.pointerId,type,stamp,at:time};
                return {clientX:sample.clientX,clientY:sample.clientY,pointerType:type};
            },
            owns(event){return !owner||owner.id===event.pointerId;},
            penRecent(){return owner?.type==='pen'&&now()-owner.at<500;},
            reset(){owner=null;}
        };
    }
    return {create,clip};
});
