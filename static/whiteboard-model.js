(function(root, factory){
    const model = factory();
    if(typeof module === "object" && module.exports) module.exports = model;
    else root.DSWhiteboardModel = model;
})(typeof window === "object" ? window : this, function(){
    "use strict";
    function applyChange(records, change){
        if(!change || typeof change.id !== "string" || !Number.isSafeInteger(change.version) || change.version < 1) return false;
        if((records.get(change.id)?.version || 0) >= change.version) return false;
        records.set(change.id, {version:change.version, order:change.order || change.version, object:change.deleted ? null : change.object});
        return true;
    }
    function sameValue(a,b){
        if(a===b)return true;
        if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
        const keys=Object.keys(a);
        return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameValue(a[key],b[key]));
    }
    function sameDrawing(a,b){
        if(!a||!b)return false;
        const keys=new Set([...Object.keys(a),...Object.keys(b)]);
        for(const key of keys){
            if(key==='x'||key==='y')continue;
            if(!sameValue(key==='lineStyle'?a[key]||'solid':a[key],key==='lineStyle'?b[key]||'solid':b[key]))return false;
        }
        return true;
    }
    function simplifyPoints(points, limit = 1200){
        if(points.length <= limit * 2) return points.slice();
        const count = points.length / 2, result = [];
        for(let i = 0; i < limit; i++){
            const index = Math.round(i * (count - 1) / (limit - 1)) * 2;
            result.push(points[index], points[index + 1]);
        }
        return result;
    }
    function shape(tool, start, end, color, stroke){
        const dimensions=tool.endsWith(':dimensions');
        if(dimensions)tool=tool.slice(0,-11);
        const dx = end.x - start.x, dy = end.y - start.y;
        if(tool==='circle' || tool==='diagram:square' || tool==='diagram:cube' || tool==='diagram:sphere'){
            const size=Math.max(Math.abs(dx),Math.abs(dy));
            end={x:start.x+(dx<0?-size:size),y:start.y+(dy<0?-size:size)};
        }
        if(tool === "rect" || tool === "ellipse" || tool==='circle' || tool.startsWith('diagram:')) return {
            type:tool.startsWith('diagram:')?'diagram':tool==='circle'?'ellipse':tool,
            ...(tool.startsWith('diagram:')?{shape:tool.slice(8)}:{}),
            ...(dimensions?{dimensions:true}:{}),
            x:Math.min(start.x,end.x), y:Math.min(start.y,end.y),
            width:Math.max(1,Math.abs(end.x-start.x)), height:Math.max(1,Math.abs(end.y-start.y)), color, stroke
        };
        return {type:tool, x:start.x, y:start.y, points:[0,0,dx,dy], color, stroke};
    }
    function zoomAround(position, oldScale, newScale, anchor){
        const scale = Math.max(.15, Math.min(4,newScale));
        return {scale, x:anchor.x - (anchor.x-position.x)/oldScale*scale,
            y:anchor.y - (anchor.y-position.y)/oldScale*scale};
    }
    function displayPixelRatio(deviceRatio,width,height){
        const native=Number.isFinite(deviceRatio)&&deviceRatio>0?deviceRatio:1;
        return Math.max(1,Math.min(native,4,Math.sqrt(12000000/Math.max(1,width*height))));
    }
    function formatBytes(bytes){
        if(!Number.isFinite(bytes)||bytes<0)return '-';
        const units=['B','kB','MB','GB','TB'];let unit=0;
        while(bytes>=1000&&unit<units.length-1){bytes/=1000;unit++;}
        return `${new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2}).format(bytes)} ${units[unit]}`;
    }
    const firstName=name=>String(name||'').trim().split(/\s+/)[0]||'';
    const snap = n=>Math.round(n/28)*28;
    function snapDiagram(value,minY=0){
        if(value.type!=='diagram'||!['axes','number-line'].includes(value.shape)||value.rotation)return value;
        const step=28,cx=value.width/2,cy=value.height/2;
        const firstX=Math.ceil(cx/step),lastX=Math.floor((boardWidth-value.width+cx)/step),firstY=Math.ceil((minY+cy)/step);
        return {...value,x:Math.max(firstX,Math.min(lastX,Math.round((value.x+cx)/step)))*step-cx,
            y:Math.max(firstY,Math.round((value.y+cy)/step))*step-cy};
    }
    const boardWidth=250*28;
    const clampX=x=>Math.max(0,Math.min(boardWidth,x));
    function viewX(x,scale,width){return boardWidth*scale<width?(width-boardWidth*scale)/2:Math.max(width-boardWidth*scale,Math.min(0,x));}
    function viewY(y,scale,height,top,bottom,toolbarTop){
        const upper=toolbarTop-top*scale,lower=Math.min(upper,height-(Math.max(top,bottom)+200*28)*scale);
        return Math.max(lower,Math.min(upper,y));
    }
    function bounds(value){
        let box;
        if(value.points){
            const xs=value.points.filter((_,i)=>!(i%2)),ys=value.points.filter((_,i)=>i%2);
            const left=Math.min(...xs),top=Math.min(...ys);
            box={x:value.x+left,y:value.y+top,width:Math.max(...xs)-left,height:Math.max(...ys)-top};
        }else{
            const lines=(value.text||'').split('\n');
            box={x:value.x,y:value.y,width:value.width||Math.max(...lines.map(s=>s.length))*value.fontSize*.65||1,
                height:value.height||lines.length*(value.fontSize||24)*1.25};
        }
        if(!value.rotation)return box;
        const angle=value.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
        const corners=[[box.x,box.y],[box.x+box.width,box.y],[box.x,box.y+box.height],[box.x+box.width,box.y+box.height]];
        const xs=[],ys=[];corners.forEach(([x,y])=>{xs.push(value.x+(x-value.x)*c-(y-value.y)*s);ys.push(value.y+(x-value.x)*s+(y-value.y)*c);});
        return {x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys)};
    }
    const rotation=angle=>Math.round((angle%360+360)%360*100)/100%360;
    function fitTransform(items){
        const boxes=items.map(item=>bounds(item.after)),left=Math.min(...boxes.map(b=>b.x)),right=Math.max(...boxes.map(b=>b.x+b.width));
        if(right-left>boardWidth+.01)throw new Error('Obrócone zaznaczenie nie mieści się na tablicy.');
        const dx=Math.max(-left,Math.min(0,boardWidth-right)),dy=Math.max(0,...items.map((item,i)=>Math.min(0,bounds(item.before).y)-boxes[i].y));
        return items.map(item=>({...item,after:{...item.after,x:Math.round((item.after.x+dx)*100)/100,y:Math.round((item.after.y+dy)*100)/100}}));
    }
    function selectionRect(a,b){return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};}
    function linkedSelection(records,keys){
        const selected=new Set(keys),groups=new Map(),membership=new Map();
        let legacy=null;
        [...records.entries()].sort((a,b)=>a[1].order-b[1].order).forEach(([key,row])=>{
            const value=row.object;if(!value)return;
            let group=value.groupId;
            if(value.type==='header')legacy=value.groupId?null:{id:key,x:value.x,bottom:value.y+value.height};
            else if(value.type==='image'&&legacy&&Math.abs(value.x-legacy.x)<1&&value.y>=legacy.bottom&&value.y-legacy.bottom<=72){
                group=group||legacy.id;legacy.bottom=value.y+value.height;
            }else legacy=null;
            if(value.type==='header')group=group||key;
            if(group){if(!groups.has(group))groups.set(group,[]);groups.get(group).push(key);membership.set(key,group);}
        });
        for(const key of keys)for(const linked of groups.get(membership.get(key))||[])selected.add(linked);
        return selected;
    }
    function coefficient(value){
        const text=String(value).replace(/\s/g,'').replace(/,/g,'.').replace(/−/g,'-');
        const number='[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
        if(!new RegExp(`^${number}(?:/${number})?$`).test(text))throw new Error('Wpisz liczbę lub ułamek.');
        const [a,b='1']=text.split('/').map(Number);
        if(!Number.isFinite(a/b)||Math.abs(a/b)>1000000)throw new Error('Sprawdź współczynniki.');
        return text;
    }
    function polynomial(mode,coefficients){
        const values=coefficients.slice(0,mode==='quadratic'?3:2).map(coefficient);
        if(values.length!==(mode==='quadratic'?3:2))throw new Error('Uzupełnij współczynniki.');
        if(mode==='quadratic'&&Number(values[0].split('/')[0])===0)throw new Error('W funkcji kwadratowej a musi być różne od zera.');
        return mode==='quadratic'?`(${values[0]})*x^2+(${values[1]})*x+(${values[2]})`:`(${values[0]})*x+(${values[1]})`;
    }
    function polynomialPreset(expression){
        const quadratic=/^\(([^()]+)\)\*x\^2\+\(([^()]+)\)\*x\+\(([^()]+)\)$/.exec(expression||'');
        const linear=/^\(([^()]+)\)\*x\+\(([^()]+)\)$/.exec(expression||'');
        const match=quadratic||linear;
        return match?{mode:quadratic?'quadratic':'linear',coefficients:match.slice(1)}:{mode:'custom',coefficients:['1','0','0']};
    }
    function graphParameters(mode){
        if(['sin','cos','tan'].includes(mode))return {labels:['a','b','p','q'],defaults:['1','1','0','0'],tex:`a\\${mode==='tan'?'tan':mode}\\left(b(x-p)\\right)+q`};
        return {
            linear:{labels:['a','b'],defaults:['1','0'],tex:'ax+b'},
            quadratic:{labels:['a','b','c'],defaults:['1','0','0'],tex:'ax^{2}+bx+c'},
            exponential:{labels:['a'],defaults:['2'],tex:'a^{x}'},
            logarithmic:{labels:['a'],defaults:['2'],tex:'\\log_{a}(x)'},
            homographic:{labels:['a','p','q'],defaults:['1','0','0'],tex:'\\frac{a}{x-p}+q'}
        }[mode]||null;
    }
    function graphExpression(mode,coefficients){
        if(['sin','cos','tan','homographic'].includes(mode)){
            const count=mode==='homographic'?3:4,values=coefficients.slice(0,count).map(coefficient);
            if(values.length!==count)throw new Error('Uzupełnij współczynniki.');
            return mode==='homographic'?`(${values[0]})/(x-(${values[1]}))+(${values[2]})`:`(${values[0]})*${mode}((${values[1]})*(x-(${values[2]})))+(${values[3]})`;
        }
        if(!['exponential','logarithmic'].includes(mode))return polynomial(mode,coefficients);
        const base=coefficient(coefficients[0]),[a,b='1']=base.split('/').map(Number),value=a/b;
        if(value<=0||value===1)throw new Error('Podstawa a musi być dodatnia i różna od 1.');
        return mode==='exponential'?`(${base})^x`:`log(x,${base})`;
    }
    function graphPreset(expression){
        const text=String(expression||'').replace(/\s/g,'');
        const simple={'sin(x)':'sin','cos(x)':'cos','tan(x)':'tan','1/x':'homographic'}[text];
        if(simple)return {mode:simple,coefficients:graphParameters(simple).defaults};
        const trig=/^\(([^()]+)\)\*(sin|cos|tan)\(\(([^()]+)\)\*\(x-\(([^()]+)\)\)\)\+\(([^()]+)\)$/.exec(text);
        const homographic=/^\(([^()]+)\)\/\(x-\(([^()]+)\)\)\+\(([^()]+)\)$/.exec(text);
        if(trig||homographic){
            const mode=trig?trig[2]:'homographic',coefficients=trig?[trig[1],trig[3],trig[4],trig[5]]:homographic.slice(1);
            try{graphExpression(mode,coefficients);return {mode,coefficients};}catch(_error){}
        }
        const exponential=/^(?:\(([^()]+)\)|([+]?\d+(?:\.\d*)?|[+]?\.\d+))\^x$/.exec(text);
        const logarithmic=/^log\(x,([^()]+)\)$/.exec(text);
        const base=exponential?.[1]||exponential?.[2]||logarithmic?.[1];
        if(base){
            const mode=exponential?'exponential':'logarithmic';
            try{graphExpression(mode,[base]);return {mode,coefficients:[base,'0','0']};}catch(_error){}
        }
        return polynomialPreset(expression);
    }
    function bindFunctionRefs(graphs,ownId,before,expression,name){
        const text=expression.replace(/^\s*[a-df-wyz]\s*\(\s*x\s*\)\s*=/,'');
        const names=new Set([...text.matchAll(/\b([a-df-wyz])\s*\(/g)].map(match=>match[1])),refs={};
        for(const ref of names){
            if(ref===name)throw new Error('Cykliczna definicja funkcji.');
            const bound=before.functionRefs?.[ref],target=graphs.get(bound);
            if(target?.expression&&(target.functionName||'f')===ref){refs[ref]=bound;continue;}
            const candidates=[...graphs].filter(([key,value])=>key!==ownId&&value?.expression&&(value.functionName||'f')===ref);
            if(!candidates.length)throw new Error(`Najpierw zdefiniuj funkcję ${ref}(x).`);
            if(candidates.length>1)throw new Error(`Kilka wykresów ma nazwę ${ref}(x). Zmień nazwę funkcji źródłowej.`);
            refs[ref]=candidates[0][0];
        }
        return refs;
    }
    function graphDefinitions(graphs,ownId,value){
        const legacy={};graphs.forEach((v,key)=>{if(key!==ownId&&v?.expression&&!Object.hasOwn(v,'functionRefs'))legacy[v.functionName||'f']=v.expression;});
        if(!value||!Object.hasOwn(value,'functionRefs'))return legacy;
        const definitions={},owners=new Map(),visited=new Set();
        function visit(key,current,depth=0){
            if(!current?.expression)throw new Error('Nie znaleziono funkcji źródłowej.');
            if(depth>16)throw new Error('Zbyt wiele zależności funkcji.');
            const name=current.functionName||'f';
            if(owners.has(name)&&owners.get(name)!==key)throw new Error('Powiązane funkcje mają powtarzające się nazwy.');
            owners.set(name,key);definitions[name]=current.expression;
            if(visited.has(key))return;visited.add(key);
            const refs=Object.hasOwn(current,'functionRefs')?current.functionRefs:Object.fromEntries(
                [...current.expression.matchAll(/\b([a-df-wyz])\s*\(/g)].map(match=>[match[1],[...graphs].find(([,v])=>v?.expression&&!Object.hasOwn(v,'functionRefs')&&(v.functionName||'f')===match[1])?.[0]]));
            for(const [label,targetId] of Object.entries(refs)){
                const target=graphs.get(targetId);
                if(!target?.expression||(target.functionName||'f')!==label)throw new Error(`Nie znaleziono funkcji ${label}(x).`);
                visit(targetId,target,depth+1);
            }
        }
        if(value.expression)visit(ownId,value);
        return definitions;
    }
    function topBoundary(objects){
        let top=0;
        for(const value of objects){
            if(!value)continue;
            if(value.rotation){top=Math.min(top,bounds(value).y);continue;}
            let y=value.y||0;
            if(Array.isArray(value.points)){
                let offset=0;for(let i=1;i<value.points.length;i+=2)offset=Math.min(offset,value.points[i]);
                y+=offset;
            }
            top=Math.min(top,y);
        }
        return Math.floor(top/28)*28;
    }
    function graphShape(start,end,color,stroke,xStep=1,yStep=1){
        const x=snap(Math.min(start.x,end.x)),y=snap(Math.min(start.y,end.y));
        return {type:'diagram',shape:'axes',x,y,width:Math.max(112,Math.round(Math.abs(end.x-start.x)/56)*56),
            height:Math.max(112,Math.round(Math.abs(end.y-start.y)/56)*56),color,stroke:2,xStep,yStep,functionRefs:{}};
    }
    function pdfPages(bounds,keepTogether=[]){
        if(!bounds || ![bounds.x,bounds.y,bounds.width,bounds.height].every(Number.isFinite) || bounds.width<=0 || bounds.height<=0) throw new Error('Tablica jest pusta.');
        if(bounds.width>20000||bounds.height>100000)throw new Error('Tablica jest za duża. Wyeksportuj mniejszy fragment.');
        const width=Math.max(400,bounds.width+40),height=width*277/190;
        if(Math.ceil((bounds.height+40)/height)>120)throw new Error('Tablica jest za duża. Wyeksportuj mniejszy fragment.');
        const pages=[],bottom=bounds.y+bounds.height+20,areas=keepTogether.filter(area=>area.height<=height).sort((a,b)=>b.y-a.y);
        for(let y=bounds.y-20;y<bottom;){
            let cut=Math.min(bottom,y+height);
            for(const area of areas)if(area.y>y+Math.min(40,height*.1)&&area.y<cut&&area.y+area.height>cut)cut=area.y-12;
            pages.push({x:bounds.x-20,y,width,height:cut-y,pixelRatio:2244/width});y=cut;
            if(pages.length>120)throw new Error('Tablica jest za duża. Wyeksportuj mniejszy fragment.');
        }
        return pages;
    }
    function pdfFilename(name,created,topic){
        const safe=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[łŁ]/g,'l').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,100);
        const parts=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Warsaw'}).formatToParts(new Date(created));
        const part=type=>parts.find(value=>value.type===type).value;
        return `${safe(name)||'uczen'}_${part('year')}-${part('month')}-${part('day')}_${safe(topic)||'zajecia'}.pdf`;
    }
    function numberLineShape(start,end,color,stroke,xStep=1){
        return {type:'diagram',shape:'number-line',x:snap(Math.min(start.x,end.x)),y:snap(start.y)-28,
            width:Math.max(168,Math.round(Math.abs(end.x-start.x)/56)*56),height:56,color,stroke,xStep};
    }
    function cropPixels(start,end,display,source){
        const left=Math.max(0,Math.min(display.width,Math.min(start.x,end.x))),top=Math.max(0,Math.min(display.height,Math.min(start.y,end.y)));
        const right=Math.max(left,Math.min(display.width,Math.max(start.x,end.x))),bottom=Math.max(top,Math.min(display.height,Math.max(start.y,end.y)));
        return {x:Math.round(left/display.width*source.width),y:Math.round(top/display.height*source.height),
            width:Math.round((right-left)/display.width*source.width),height:Math.round((bottom-top)/display.height*source.height)};
    }
    return {applyChange,sameDrawing,simplifyPoints,shape,zoomAround,displayPixelRatio,formatBytes,firstName,snap,snapDiagram,boardWidth,clampX,viewX,viewY,bounds,rotation,fitTransform,selectionRect,linkedSelection,polynomial,polynomialPreset,graphParameters,graphExpression,graphPreset,bindFunctionRefs,graphDefinitions,topBoundary,graphShape,numberLineShape,pdfPages,pdfFilename,cropPixels};
});
