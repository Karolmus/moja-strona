(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardTheme=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const originals=new WeakMap(),colors=new Map();
    const palette={'#202631':'#edf0f5','#263747':'#edf0f5','#000000':'#edf0f5','#2563eb':'#83afff','#dc2626':'#ff9191',
        '#16865c':'#70d9ad','#702fa0':'#c6a1f2','#e77817':'#ffb879','#c79c08':'#eed57d','#0891b2':'#70d9eb','#db4186':'#fa9cc5','#7b8491':'#bac3cf'};
    function color(value,dark){
        if(!dark||typeof value!=='string'||!/^#[\da-f]{6}$/i.test(value))return value;
        const key=value.toLowerCase();if(palette[key])return palette[key];if(colors.has(key))return colors.get(key);
        let rgb=[1,3,5].map(i=>parseInt(key.slice(i,i+2),16));
        const luminance=channels=>channels.map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;}).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
        while((luminance(rgb)+.05)/(.011+.05)<4.5)rgb=rgb.map(n=>Math.min(255,n+(255-n)*.12));
        const result='#'+rgb.map(n=>Math.round(n).toString(16).padStart(2,'0')).join('');
        if(colors.size>=256)colors.delete(colors.keys().next().value);
        colors.set(key,result);return result;
    }
    function set(node,field,value,dark){
        let saved=originals.get(node);if(!saved){saved={};originals.set(node,saved);}
        const display=color(value,dark);saved[field]={value,display};
        if(node.getAttr(field)!==display)node.setAttr(field,display);
    }
    function paint(node,dark){
        for(const field of ['fill','stroke']){
            const current=node.getAttr(field),saved=originals.get(node)?.[field];
            if(typeof current==='string')set(node,field,saved&&current===saved.display?saved.value:current,dark);
        }
        node.getChildren?.().forEach(child=>paint(child,dark));return node;
    }
    function preferred(storage,media){
        try{const saved=(storage??localStorage).getItem('dsBoardTheme');if(saved==='dark'||saved==='light')return saved==='dark';}catch(_error){}
        return (media??window.matchMedia('(prefers-color-scheme: dark)')).matches;
    }
    return {color,set,paint,preferred};
});
