(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardTheme=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const originals=new WeakMap(),colors=new Map(),clips=new WeakMap();
    let papers=[],paperVersion=0,paperSignature='';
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
        const display=color(value,dark);saved[field]={value,display};saved.dark=dark;
        if(node.getAttr(field)!==display)node.setAttr(field,display);
        if(dark&&display!==value&&node.getSceneFunc&&!saved.scene)installPaperInk(node,saved);
    }

    function surfaces(regions){
        const signature=JSON.stringify(regions.map(region=>region.points));
        if(signature===paperSignature)return false;
        paperSignature=signature;papers=regions;paperVersion++;return true;
    }

    function contains(polygon,point){
        let sign=0;
        for(let i=0;i<polygon.length;i++){
            const a=polygon[i],b=polygon[(i+1)%polygon.length],cross=(b.x-a.x)*(point.y-a.y)-(b.y-a.y)*(point.x-a.x);
            if(Math.abs(cross)<.00001)continue;
            if(sign&&cross*sign<0)return false;
            sign=Math.sign(cross);
        }
        return true;
    }

    function paperClip(node){
        const stage=node.getStage(),transform=node.getAbsoluteTransform(stage);
        const key=[paperVersion,...transform.getMatrix(),...['data','points','text','width','height','radiusX','radiusY','strokeWidth'].map(field=>node.getAttr(field))];
        const cached=clips.get(node);if(cached&&key.every((value,i)=>value===cached.key[i]))return cached;
        const box=node.getClientRect({relativeTo:stage}),corners=[{x:box.x,y:box.y},{x:box.x+box.width,y:box.y},
            {x:box.x+box.width,y:box.y+box.height},{x:box.x,y:box.y+box.height}];
        const matching=papers.filter(({bounds:b})=>box.x<=b.x+b.width&&box.x+box.width>=b.x&&box.y<=b.y+b.height&&box.y+box.height>=b.y);
        const inverse=transform.copy().invert();
        const result={key,covered:matching.some(region=>corners.every(point=>contains(region.points,point))),
            polygons:matching.map(region=>region.points.map(point=>inverse.point(point)))};
        clips.set(node,result);return result;
    }

    function installPaperInk(node,saved){
        const scene=node.getSceneFunc();if(!scene)return;
        saved.scene=scene;
        node.sceneFunc(function(context,shape){
            if(!saved.dark||!papers.length||shape.globalCompositeOperation()==='destination-out')return scene.call(this,context,shape);
            const fields=['fill','stroke'].filter(field=>saved[field]&&saved[field].value!==saved[field].display);
            if(!fields.length)return scene.call(this,context,shape);
            const clip=paperClip(shape);
            if(!clip.polygons.length)return scene.call(this,context,shape);
            const original=()=>{
                const values=fields.map(field=>shape.attrs[field]);
                fields.forEach(field=>{shape.attrs[field]=saved[field].value;});
                try{scene.call(this,context,shape);}
                finally{fields.forEach((field,i)=>{shape.attrs[field]=values[i];});}
            };
            if(clip.covered)return original();
            scene.call(this,context,shape);
            // Only the image area uses source ink; the surrounding dark canvas keeps its contrast.
            context.save();context.beginPath();
            for(const points of clip.polygons){
                context.moveTo(points[0].x,points[0].y);
                for(const point of points.slice(1))context.lineTo(point.x,point.y);
                context.closePath();
            }
            context.clip();try{original();}finally{context.restore();}
        });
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
    return {color,set,paint,preferred,surfaces};
});
