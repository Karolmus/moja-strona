(function(root,factory){
    const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardCalculatorState=api;
})(globalThis,function(){
    'use strict';
    const allowed=new Set(['expression','result','resultTex','mode','width','height','params','x','y']);
    function merge(current,local,fields){
        if(current?.type!=='calculator'||local?.type!=='calculator')return null;
        if(!fields.includes('mode')&&(current.mode||'arithmetic')!==(local.mode||'arithmetic'))return null;
        const next={...current};
        for(const field of fields){
            if(allowed.has(field))next[field]=local[field];
            else if(/^params:[a-z]+$/.test(field)){
                const name=field.slice(7);next.params={...next.params,[name]:local.params?.[name]||''};
            }
        }
        return next;
    }
    return {merge};
});
