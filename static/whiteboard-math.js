(function(){
    'use strict';
    let loading, sequence=Promise.resolve();
    function ensure(){
        if(loading) return loading;
        loading=new Promise((resolve,reject)=>{
            window.MathJax={tex:{packages:{'[+]':['ams'],'[-]':['autoload','require','newcommand','configmacros','noundefined']},maxBuffer:6000,maxMacros:1000},
                svg:{fontCache:'none'},startup:{typeset:false}};
            const script=document.createElement('script');
            script.src=new URL('static/lib/mathjax/tex-svg.js?v=3.2.2',document.baseURI).href;
            script.onload=()=>window.MathJax.startup.promise.then(resolve,reject);
            script.onerror=()=>{script.remove();loading=null;reject(new Error('Nie udało się wczytać wzorów.'));};
            document.head.appendChild(script);
        });
        return loading;
    }
    function sanitize(svg,color,fontSize){
        if(svg.querySelector('[data-mml-node="merror"]')) throw new Error('Nieprawidłowy wzór.');
        const box=svg.getAttribute('viewBox')?.split(/\s+/).map(Number);
        if(!box || box.length!==4 || box.some(n=>!Number.isFinite(n)) || box[2]<=0 || box[3]<=0) throw new Error('Nieprawidłowy wzór.');
        const width=Math.max(12,box[2]*fontSize/1000),height=Math.max(12,box[3]*fontSize/1000);
        if(width>10000 || height>10000) throw new Error('Wzór jest za duży.');
        const tags=new Set(['svg','g','path','defs','use','rect','line','circle','ellipse','polygon','polyline','title','desc','text','tspan']);
        const attrs=new Set(['xmlns','viewBox','width','height','fill','stroke','stroke-width','transform','d','x','y',
            'x1','x2','y1','y2','cx','cy','r','rx','ry','points','opacity','fill-rule','stroke-linecap','stroke-linejoin','id','href','xlink:href',
            'font-size','font-family','text-anchor','dx','dy']);
        for(const node of [svg,...svg.querySelectorAll('*')]){
            if(!tags.has(node.localName)) throw new Error('Nieobsługiwany element wzoru.');
            for(const attr of [...node.attributes]){
                if(!attrs.has(attr.name)) node.removeAttribute(attr.name);
                else if((attr.name==='href' || attr.name==='xlink:href') && !/^#[a-zA-Z0-9_.:-]+$/.test(attr.value)) throw new Error('Niedozwolony odnośnik we wzorze.');
                else if(/url\s*\(/i.test(attr.value)) throw new Error('Niedozwolony odnośnik we wzorze.');
            }
        }
        svg.setAttribute('xmlns','http://www.w3.org/2000/svg');
        svg.setAttribute('width',String(width));svg.setAttribute('height',String(height));
        svg.setAttribute('fill',color);svg.setAttribute('color',color);
        // MathJax paths use currentColor; the standalone image needs its own color.
        svg.setAttribute('style',`color:${color}`);
        const output=new XMLSerializer().serializeToString(svg);
        if(output.length>400000) throw new Error('Wzór jest za duży.');
        return {svg:output,width:Math.round(width*100)/100,height:Math.round(height*100)/100};
    }
    async function render(tex,fontSize=32,color='#202631'){
        if(typeof tex!=='string' || !tex.trim() || tex.length>4000 || !/^#[0-9a-f]{6}$/i.test(color)
            || !Number.isFinite(fontSize) || fontSize<12 || fontSize>96) throw new Error('Nieprawidłowy wzór.');
        if(window.DSWhiteboardText)tex=window.DSWhiteboardText.renderTex(tex);
        await ensure();
        const task=sequence.catch(()=>{}).then(async()=>{
            window.MathJax.texReset();
            const result=await window.MathJax.tex2svgPromise(tex,{display:true});
            const svg=result.querySelector('svg');
            if(!svg) throw new Error('Nieprawidłowy wzór.');
            return sanitize(svg,color,fontSize);
        });
        sequence=task;
        return task;
    }
    window.DSWhiteboardMath={ensure,render};
})();
