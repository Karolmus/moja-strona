(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardHistory=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function repeat(step,allowed=()=>true,timers={set:(fn,delay)=>setTimeout(fn,delay),clear:id=>clearTimeout(id)}){
        let timer=null,active=false;
        function stop(){active=false;if(timer!==null)timers.clear(timer);timer=null;}
        function tick(){timer=null;if(!active||!allowed()){stop();return;}step();if(active)timer=timers.set(tick,200);}
        return {start(){if(active)return;active=true;tick();},stop};
    }
    return {repeat};
});
