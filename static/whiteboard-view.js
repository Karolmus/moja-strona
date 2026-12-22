(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardView=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function valid(view){
        return Boolean(view)&&['x','y','scale'].every(key=>Number.isFinite(view[key]))&&Math.abs(view.x)<=1000000&&Math.abs(view.y)<=1000000&&view.scale>=.15&&view.scale<=4;
    }
    function capture(position,scale,viewport){
        return {x:((viewport.left+viewport.width)/2-position.x)/scale,y:(viewport.top-position.y)/scale,scale};
    }
    function position(view,viewport){return {x:(viewport.left+viewport.width)/2-view.x*view.scale,y:viewport.top-view.y*view.scale};}
    function arrows({move,allowed=()=>true,frame=requestAnimationFrame,cancel=cancelAnimationFrame,now=()=>performance.now()}){
        const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]},held=new Set();
        let task=null,last=0,x=0,y=0;
        function stop(){
            if(task!==null)cancel(task);
            task=null;held.clear();x=y=0;
        }
        function tick(time){
            task=null;
            if(!allowed()){stop();return;}
            // Integrate real frame time, not the operating system's key-repeat rate.
            const dt=Math.max(0,Math.min(50,time-last));last=time;
            let dx=0,dy=0;
            for(const key of held){dx+=directions[key][0];dy+=directions[key][1];}
            const length=Math.hypot(dx,dy);
            if(length){x+=dx/length*720*dt/1000;y+=dy/length*720*dt/1000;}
            const blend=1-Math.exp(-dt/50),mx=x*blend,my=y*blend;
            x-=mx;y-=my;
            if(mx||my)move(mx,my);
            if(held.size||Math.hypot(x,y)>.1)task=frame(tick);
            else{if(x||y)move(x,y);x=y=0;}
        }
        function press(key){
            const direction=directions[key];
            if(!direction||held.has(key)||!allowed())return;
            held.add(key);x+=direction[0]*28;y+=direction[1]*28;
            if(task===null){last=now();task=frame(tick);}
        }
        function release(key){held.delete(key);}
        return {press,release,stop};
    }
    function create({storage=()=>localStorage,setTimer=setTimeout,clearTimer=clearTimeout}={}){
        let key='',pending=null,written='',timer=null;
        function flush(){
            clearTimer(timer);timer=null;if(!key||pending===null)return;
            try{storage().setItem(key,pending);written=pending;pending=null;}catch(_error){}
        }
        function open(userId,boardId){
            flush();key='';pending=null;written='';
            if(!userId||!boardId)return null;
            key=`ds-whiteboard-view:v1:${userId}:${boardId}`;
            try{
                const view=JSON.parse(storage().getItem(key));if(!valid(view))return null;
                written=JSON.stringify(view);return {x:view.x,y:view.y,scale:view.scale};
            }catch(_error){return null;}
        }
        function update(view){
            if(!key||!valid(view))return;
            const next=JSON.stringify({x:Math.round(view.x*1000)/1000,y:Math.round(view.y*1000)/1000,scale:view.scale});
            if(next===pending||next===written&&pending===null)return;
            clearTimer(timer);pending=next===written?null:next;
            if(pending!==null)timer=setTimer(flush,450);
        }
        return {open,update,flush};
    }
    return {valid,capture,position,arrows,create};
});
