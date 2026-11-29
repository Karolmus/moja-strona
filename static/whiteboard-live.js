(function(root,factory){
    const live=factory();
    if(typeof module==='object'&&module.exports)module.exports=live;
    else root.DSWhiteboardLive=live;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function preview(value){
        const result=structuredClone(value),count=result.points?.length/2;
        if(count>180){
            const indices=Array.from({length:180},(_,i)=>Math.round(i*(count-1)/179));
            result.points=indices.flatMap(index=>value.points.slice(index*2,index*2+2));
            if(value.pressures)result.pressures=indices.map(index=>value.pressures[index]);
        }
        return result;
    }
    function connect({request,clientId,onFrames,onRevision,isHidden=()=>document.hidden,
        clock={setTimeout:(fn,delay)=>setTimeout(fn,delay),clearTimeout:id=>clearTimeout(id),now:()=>Date.now()}}){
        let board='',sequence=0,generation=0,timer,busy=false,peers=0,lastTick=0;
        let state={pointer:null,draft:null,view:null,cancelled:null,laser:null};
        async function tick(){
            clock.clearTimeout(timer);
            if(!board||busy||isHidden())return;
            busy=true;lastTick=clock.now();const current=generation,room=board;
            try{
                const result=await request(`/api/boards/${encodeURIComponent(room)}/live`,{method:'POST',body:JSON.stringify({client_id:clientId,sequence,...state})});
                if(current!==generation)return;
                peers=result.frames.length;onFrames(result.frames);onRevision(result.revision);
            }catch(error){
                if(current===generation&&[401,403,404].includes(error.status))board='';
            }finally{
                busy=false;
                if(board)timer=clock.setTimeout(tick,peers||state.draft&&!state.draft.complete?180:700);
            }
        }
        return {
            open(next){generation++;board=next;peers=0;sequence++;state={pointer:null,draft:null,view:null,cancelled:null,laser:null};clock.clearTimeout(timer);if(!busy)tick();},
            update(patch){Object.assign(state,patch);sequence++;if(board&&!busy){clock.clearTimeout(timer);timer=clock.setTimeout(tick,Math.max(0,180-(clock.now()-lastTick)));}},
            resume(){if(!busy)tick();},
            close(){generation++;board='';clock.clearTimeout(timer);},
        };
    }
    return {preview,connect};
});
