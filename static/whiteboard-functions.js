(function(){
    'use strict';
    let loading;
    const cache=new Map();
    function ensure(){
        if(window.DeltaSigmaGraph)return Promise.resolve();
        if(!loading)loading=new Promise((resolve,reject)=>{
            const script=document.createElement('script');script.src='static/lib/mathjs/graph.min.js?v=20261129-absolute-latex';
            script.onload=resolve;script.onerror=()=>{script.remove();loading=null;reject(new Error('Nie udało się wczytać wykresu.'));};
            document.head.appendChild(script);
        });
        return loading;
    }
    function compile(expression,definitions={},name=null){
        const key=JSON.stringify([expression,definitions,name]);
        if(cache.has(key))return cache.get(key);
        const compiled=window.DeltaSigmaGraph.compile(expression,definitions,name);
        if(cache.size>=48)cache.delete(cache.keys().next().value);
        cache.set(key,compiled);return compiled;
    }
    window.DSWhiteboardFunctions={ensure,compile,normalize:value=>window.DeltaSigmaGraph.normalize(value),asymptotes(value,definitions){
        return window.DeltaSigmaGraph.asymptotes(compile(value.expression,definitions,value.functionName||'f'),value.width,(value.xStep||1)*(value.xUnit==='pi'?Math.PI:1));
    },curve(value,definitions){
        return window.DeltaSigmaGraph.curve(compile(value.expression,definitions,value.functionName||'f'),value.width,value.height,(value.xStep||1)*(value.xUnit==='pi'?Math.PI:1),value.yStep||1);
    }};
})();
