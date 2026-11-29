(function(root,factory){
    const feedback=factory();
    if(typeof module==='object'&&module.exports)module.exports=feedback;
    else root.DSWhiteboardFeedback=feedback;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function create(render,clock={setTimeout:(fn,delay)=>setTimeout(fn,delay),clearTimeout:id=>clearTimeout(id)}){
        let target='',shown='',timer=null;
        const show=state=>{timer=null;if(state!==shown){shown=state;render(state);}};
        return {update(pending,online){
            const next=!online?'error':pending?'pending':'saved';
            if(next===target)return;
            target=next;clock.clearTimeout(timer);timer=null;
            if(next==='error'||!shown||shown==='error')show(next);
            else if(next!==shown)timer=clock.setTimeout(()=>show(next),next==='pending'?250:850);
        }};
    }
    return {create};
});
