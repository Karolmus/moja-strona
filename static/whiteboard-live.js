(function(root,factory){
    const live=factory();
    if(typeof module==='object'&&module.exports)module.exports=live;
    else root.DSWhiteboardLive=live;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const MAX_PREVIEW_POINTS=512,ACTIVE_INTERVAL=80,MOTION_WINDOW=450;
    function preview(value){
        const result=structuredClone(value),count=result.points?.length/2;
        if(count>MAX_PREVIEW_POINTS){
            const indices=Array.from({length:MAX_PREVIEW_POINTS},(_,i)=>Math.round(i*(count-1)/(MAX_PREVIEW_POINTS-1)));
            result.points=indices.flatMap(index=>value.points.slice(index*2,index*2+2));
            if(value.pressures)result.pressures=indices.map(index=>value.pressures[index]);
        }
        return result;
    }
    function snapshots(){
        let cached=new Map();
        return {known:()=>Object.fromEntries([...cached].map(([key,frame])=>[key,{token:frame.token,...frame.parts}])),clear(){cached.clear();},
            receive(result){
                if(result.protocol!==2){cached.clear();return result.frames;}
                const next=new Map();
                try{
                    for(const packet of result.frames){
                        if(typeof packet.token!=='string'||!/^[0-9a-f]{16}$/.test(packet.token))throw new Error('Nieprawidłowy podgląd tablicy.');
                        const {unchanged,partial,...frame}=packet,previous=cached.get(frame.client_id);
                        if(frame.draft?.object?.pointsDelta){
                            const {pointsDelta,pressureInts,...object}=frame.draft.object;
                            if(!Array.isArray(pointsDelta)||pointsDelta.length%2||pointsDelta.length>MAX_PREVIEW_POINTS*2||pointsDelta.some(n=>!Number.isSafeInteger(n))||pressureInts&&(!Array.isArray(pressureInts)||pressureInts.length!==pointsDelta.length/2||pressureInts.some(n=>!Number.isSafeInteger(n)||n<0||n>100)))throw new Error('Nieprawidłowy zapis pisma.');
                            const coordinates=[];
                            pointsDelta.forEach((value,i)=>coordinates.push(value+(i>=2?coordinates[i-2]:0)));
                            object.points=coordinates.map(value=>value/100);
                            if(pressureInts)object.pressures=pressureInts.map(value=>value/100);
                            frame.draft={...frame.draft,object};
                        }
                        if(unchanged&&previous?.token!==frame.token)throw new Error('Odświeżanie podglądu tablicy.');
                        if(partial&&(!previous||['draft','text','view'].some(field=>!Object.hasOwn(frame,field)&&(!frame.parts?.[field]||previous.parts?.[field]!==frame.parts[field]))))throw new Error('Odświeżanie podglądu tablicy.');
                        next.set(frame.client_id,unchanged||partial?{...previous,...frame}:frame);
                    }
                }catch(error){cached.clear();throw error;}
                cached=next;return [...cached.values()];
            }};
    }
    function connect({request,clientId,onFrames,onRevision,isHidden=()=>document.hidden,
        clock={setTimeout:(fn,delay)=>setTimeout(fn,delay),clearTimeout:id=>clearTimeout(id),now:()=>Date.now()}}){
        let board='',sequence=0,generation=0,timer,busy=false,peers=0,lastTick=0,remoteActive=false,failures=0;
        let motionUntil=0,sharedText=false;const peerPointers=new Map(),received=snapshots();
        let state={pointer:null,draft:null,view:null,cancelled:null,laser:null,summon:null,text:null};
        const active=frame=>Boolean(frame.pointer?.drawing||frame.draft&&!frame.draft.complete||frame.laser);
        const fast=()=>active(state)||remoteActive||clock.now()<motionUntil;
        async function tick(){
            clock.clearTimeout(timer);
            if(!board||busy||isHidden())return;
            busy=true;lastTick=clock.now();const current=generation,room=board;
            try{
                const result=await request(`/api/boards/${encodeURIComponent(room)}/live`,{method:'POST',body:JSON.stringify({client_id:clientId,sequence,...state,protocol:2,known:received.known()})});
                if(current!==generation)return;
                const frames=received.receive(result);
                failures=0;peers=frames.length;remoteActive=frames.some(active);
                const present=new Set();
                for(const frame of frames){
                    present.add(frame.client_id);const pointer=JSON.stringify([frame.pointer,frame.text]);
                    if((frame.pointer||frame.text)&&peerPointers.get(frame.client_id)!==pointer)motionUntil=clock.now()+MOTION_WINDOW;
                    peerPointers.set(frame.client_id,pointer);
                }
                for(const key of peerPointers.keys())if(!present.has(key))peerPointers.delete(key);
                onFrames(frames);onRevision(result.revision);
            }catch(error){
                if(current===generation){
                    failures=error.status===429?5:Math.min(5,failures+1);
                    if([401,403,404].includes(error.status))board='';
                }
            }finally{
                busy=false;
                if(board){
                    const wait=current!==generation?0:failures?Math.min(10000,500*2**failures):fast()?Math.max(0,ACTIVE_INTERVAL-(clock.now()-lastTick)):peers?180:700;
                    timer=clock.setTimeout(tick,wait);
                }
            }
        }
        return {
            open(next){generation++;board=next;received.clear();sharedText=false;peers=0;remoteActive=false;motionUntil=0;peerPointers.clear();failures=0;sequence++;state={pointer:null,draft:null,view:null,cancelled:null,laser:null,summon:null,text:null};clock.clearTimeout(timer);if(!busy)tick();},
            update(patch){
                if(!Object.entries(patch).some(([key,value])=>JSON.stringify(state[key])!==JSON.stringify(value)))return;
                if(patch.text)sharedText=true;
                if(patch.summon||Object.hasOwn(patch,'text')||patch.pointer&&JSON.stringify(state.pointer)!==JSON.stringify(patch.pointer))motionUntil=clock.now()+MOTION_WINDOW;
                Object.assign(state,patch);sequence++;
                if(board&&!busy&&!failures){clock.clearTimeout(timer);timer=clock.setTimeout(tick,Math.max(0,(fast()?ACTIVE_INTERVAL:120)-(clock.now()-lastTick)));}
            },
            resume(){if(!busy)tick();},
            close(){
                if(board&&sharedText){
                    const path=`/api/boards/${encodeURIComponent(board)}/live`,body=JSON.stringify({client_id:clientId,sequence:++sequence,text:null});
                    Promise.resolve().then(()=>request(path,{method:'POST',body,keepalive:true})).catch(()=>{});
                }
                received.clear();sharedText=false;generation++;board='';clock.clearTimeout(timer);
            },
        };
    }
    return {MAX_PREVIEW_POINTS,ACTIVE_INTERVAL,preview,connect,snapshots};
});
