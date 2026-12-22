(function(root,factory){
    const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardLessonClock=api;
})(globalThis,function(){
    'use strict';
    function create(now=()=>performance.now()){
        let seconds=0,remaining=0,received=now(),at=-Infinity;
        return {
            sync(value){if(Number.isFinite(value?.at)&&value.at<at)return;at=Number.isFinite(value?.at)?value.at:at;seconds=Math.max(0,Number(value?.seconds)||0);remaining=Math.max(0,Number(value?.remaining)||0);received=now();},
            elapsed(){return Math.floor(seconds+Math.min(remaining,Math.max(0,(now()-received)/1000)));},
            reset(){seconds=remaining=0;received=now();at=-Infinity;}
        };
    }
    return {create};
});
