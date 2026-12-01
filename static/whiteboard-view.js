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
    return {valid,capture,position,create};
});
