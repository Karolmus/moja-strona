(function(root,factory){
    const live=factory();
    if(typeof module==='object'&&module.exports)module.exports=live;
    else root.DSWhiteboardLive=live;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const MAX_PREVIEW_POINTS=512,ACTIVE_INTERVAL=80;
    function preview(value){
        const result=structuredClone(value),count=result.points?.length/2;
        if(count>MAX_PREVIEW_POINTS){
            const indices=Array.from({length:MAX_PREVIEW_POINTS},(_,i)=>Math.round(i*(count-1)/(MAX_PREVIEW_POINTS-1)));
            result.points=indices.flatMap(index=>value.points.slice(index*2,index*2+2));
            if(value.pressures)result.pressures=indices.map(index=>value.pressures[index]);
        }
        return result;
    }
    function connect({request,clientId,onFrames,onRevision,isHidden=()=>document.hidden,
        clock={setTimeout:(fn,delay)=>setTimeout(fn,delay),clearTimeout:id=>clearTimeout(id),now:()=>Date.now()}}){
        let board='',sequence=0,generation=0,timer,busy=false,peers=0,lastTick=0,remoteActive=false,failures=0;
        let state={pointer:null,draft:null,view:null,cancelled:null,laser:null};
        const active=frame=>Boolean(frame.pointer?.drawing||frame.draft&&!frame.draft.complete||frame.laser);
        async function tick(){
            clock.clearTimeout(timer);
            if(!board||busy||isHidden())return;
            busy=true;lastTick=clock.now();const current=generation,room=board;
            try{
                const result=await request(`/api/boards/${encodeURIComponent(room)}/live`,{method:'POST',body:JSON.stringify({client_id:clientId,sequence,...state})});
                if(current!==generation)return;
                failures=0;peers=result.frames.length;remoteActive=result.frames.some(active);onFrames(result.frames);onRevision(result.revision);
            }catch(error){
                if(current===generation){
                    failures=error.status===429?5:Math.min(5,failures+1);
                    if([401,403,404].includes(error.status))board='';
                }
            }finally{
                busy=false;
                if(board){
                    const wait=current!==generation?0:failures?Math.min(10000,500*2**failures):active(state)||remoteActive?Math.max(0,ACTIVE_INTERVAL-(clock.now()-lastTick)):peers?180:700;
                    timer=clock.setTimeout(tick,wait);
                }
            }
        }
        return {
            open(next){generation++;board=next;peers=0;remoteActive=false;failures=0;sequence++;state={pointer:null,draft:null,view:null,cancelled:null,laser:null};clock.clearTimeout(timer);if(!busy)tick();},
            update(patch){
                if(!Object.entries(patch).some(([key,value])=>JSON.stringify(state[key])!==JSON.stringify(value)))return;
                Object.assign(state,patch);sequence++;
                if(board&&!busy&&!failures){clock.clearTimeout(timer);timer=clock.setTimeout(tick,Math.max(0,(active(state)||remoteActive?ACTIVE_INTERVAL:120)-(clock.now()-lastTick)));}
            },
            resume(){if(!busy)tick();},
            close(){generation++;board='';clock.clearTimeout(timer);},
        };
    }
    return {MAX_PREVIEW_POINTS,ACTIVE_INTERVAL,preview,connect};
});
