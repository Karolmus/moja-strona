(function(root,factory){
    const geometry=factory(typeof module==='object'&&module.exports?require('./whiteboard-chemistry.js'):root.DSWhiteboardChemistry);
    if(typeof module==='object' && module.exports) module.exports=geometry;
    else root.DSWhiteboardGeometry=geometry;
})(typeof window==='object'?window:this,function(Chemistry){
    'use strict';
    const types=['triangle','right-triangle','square','diamond','parallelogram','trapezoid','right-trapezoid','angle','axes',
        'number-line','double-arrow','cube','cuboid','prism','pyramid','cylinder','cone','sphere','plane','sector',...(Chemistry?.templates.map(item=>item.id)||[])];
    const vertexDefaults={triangle:[.5,.05,.95,.95,.05,.95],'right-triangle':[.06,.06,.06,.94,.94,.94],
        diamond:[.5,.04,.96,.5,.5,.96,.04,.5],parallelogram:[.25,.08,.96,.08,.75,.92,.04,.92],
        trapezoid:[.25,.08,.75,.08,.96,.92,.04,.92],'right-trapezoid':[.08,.08,.65,.08,.96,.92,.08,.92],
        angle:[.92,.88,.08,.88,.67,.08],plane:[.20,.20,.96,.20,.80,.80,.04,.80]};
    const vertices=(type,options={})=>vertexDefaults[type]?(options.vertices||vertexDefaults[type]).slice():null;
    const heightShapes=['rect','square','triangle','right-triangle','diamond','parallelogram','trapezoid','right-trapezoid','plane'];
    function altitude(type,w,h,options={}){
        if(!heightShapes.includes(type))return null;
        if(type==='rect'||type==='square'){
            const inset=type==='square'?.08:0;
            return {start:[w/2,inset*h],foot:[w/2,(1-inset)*h],base:[inset*w,(1-inset)*h,(1-inset)*w,(1-inset)*h]};
        }
        const points=vertices(type,options).map((n,i)=>n*(i%2?h:w)),count=points.length/2;
        const project=(a,b,start)=>{
            const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
            if(length<1e-8)return null;
            const t=((start[0]-a[0])*dx+(start[1]-a[1])*dy)/length,foot=[a[0]+t*dx,a[1]+t*dy];
            if(t<-.000001||t>1.000001||Math.hypot(start[0]-foot[0],start[1]-foot[1])<.001)return null;
            return {start,foot,base:[...a,...b],offset:Math.abs(t-.5)};
        };
        const candidates=(a,b)=>Array.from({length:count},(_,i)=>i).filter(i=>i!==a&&i!==b)
            .map(i=>project(points.slice(2*a,2*a+2),points.slice(2*b,2*b+2),points.slice(2*i,2*i+2)))
            .filter(Boolean).sort((a,b)=>a.offset-b.offset);
        // Prefer the lower edge; an obtuse/deformed figure may need a different base.
        let result=candidates(count-1,count-2)[0];
        for(let i=0;!result&&i<count;i++)result=candidates(i,(i+1)%count)[0];
        return result||null;
    }
    function piLabel(value){
        if(!value)return '0';
        const sign=value<0?'-':'';value=Math.abs(value);
        for(const denominator of [1,2,4,8,12]){
            const numerator=Math.round(value*denominator);
            if(Math.abs(numerator/denominator-value)<1e-8)return sign+(numerator===1?'':numerator)+'\u03c0'+(denominator===1?'':'/'+denominator);
        }
        return sign+String(Number(value.toFixed(3))).replace('.',',')+'\u03c0';
    }
    function angleMarker(items,center,a,b,radius,options={},dimension=false){
        const sx=options.scaleX||1,sy=options.scaleY||1,start=Math.atan2(a[1],a[0]),delta=Math.atan2(a[0]*b[1]-a[1]*b[0],a[0]*b[0]+a[1]*b[1]);
        if(radius<=0||Math.hypot(...a)<1e-8||Math.hypot(...b)<1e-8)return;
        const points=[];
        for(let i=0;i<=32;i++){const angle=start+delta*i/32;points.push(center[0]+radius*Math.cos(angle)/sx,center[1]+radius*Math.sin(angle)/sy);}
        const right=Math.abs(Math.abs(delta)-Math.PI/2)<.001;
        if(right&&items.some(item=>item.rightAngle&&item.markerCenter&&Math.hypot(item.markerCenter[0]-center[0],item.markerCenter[1]-center[1])<1e-6))return;
        items.push({kind:'line',points,arc:true,dimension,rightAngle:right,markerCenter:center,markerRadius:radius});
        if(right){
            const mid=start+delta/2,dot=Math.max(.6,Math.min(2,radius*.06));
            items.push({kind:'ellipse',x:center[0]+radius*.6*Math.cos(mid)/sx,y:center[1]+radius*.6*Math.sin(mid)/sy,rx:dot/sx,ry:dot/sy,filled:true,dimension,rightAngle:true,markerCenter:center});
        }
    }
    function labelLayout(items,w,h,stroke){
        if(!items.some(item=>item.annotation))return;
        const segments=[],dots=[],placed=[];
        for(const item of items){
            let points=item.points;
            if(item.kind==='ellipse'){
                if(item.filled){dots.push({x:item.x-item.rx,y:item.y-item.ry,width:2*item.rx,height:2*item.ry});continue;}
                points=Array.from({length:97},(_,i)=>{const a=i*Math.PI/48;return [item.x+item.rx*Math.cos(a),item.y+item.ry*Math.sin(a)];}).flat();
            }
            if(!points)continue;
            for(let i=2;i<points.length;i+=2)segments.push([points[i-2],points[i-1],points[i],points[i+1],item.dimension?1.5:stroke]);
            if(item.closed)segments.push([points.at(-2),points.at(-1),points[0],points[1],stroke]);
        }
        const overlaps=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
        const crosses=(box,[x1,y1,x2,y2,width],gap=2)=>{
            const pad=gap+width/2,left=box.x-pad,right=box.x+box.width+pad,top=box.y-pad,bottom=box.y+box.height+pad;
            let low=0,high=1;
            for(const [a,d,min,max] of [[x1,x2-x1,left,right],[y1,y2-y1,top,bottom]]){
                if(Math.abs(d)<1e-10){if(a<min||a>max)return false;}
                else{const u=(min-a)/d,v=(max-a)/d;low=Math.max(low,Math.min(u,v));high=Math.min(high,Math.max(u,v));if(low>high)return false;}
            }
            return true;
        };
        for(const label of items.filter(item=>item.annotation)){
            const original=label.fontSize,origin=[label.x+(label.width||original)/2,label.y+original/2];let best;
            const widthFactor=label.labelAngle?label.text.length*.55+.2:label.text.length*.7+.25;
            for(const factor of [1,.85,.7,.55]){
                const fontSize=Math.max(8,original*factor),width=fontSize*widthFactor,height=fontSize*1.1,candidates=[];
                const add=(x,y)=>candidates.push({x:x-width/2,y:y-height/2,width,height});
                if(label.labelSegment){
                    const [x1,y1,x2,y2]=label.labelSegment,dx=x2-x1,dy=y2-y1,length=Math.hypot(dx,dy)||1,nx=dy/length,ny=-dx/length;
                    const distance=(Math.abs(nx)*width+Math.abs(ny)*height)/2+stroke/2+4;
                    for(const gap of [0,4,10,20])for(const t of [.5,.4,.6,.3,.7,.2,.8,.1,.9])for(const side of [1,-1])add(x1+dx*t+nx*(distance+gap)*side,y1+dy*t+ny*(distance+gap)*side);
                }else if(label.labelAngle){
                    const {center,angle,radius,spread}=label.labelAngle;
                    for(const t of [.62,.75,.85,.55,.5])for(const offset of [0,.25,-.25,.5,-.5])add(center[0]+radius*t*Math.cos(angle+spread*offset),center[1]+radius*t*Math.sin(angle+spread*offset));
                }else{
                    for(const dx of [0,8,-8,16,-16,24,-24])for(const dy of [0,8,-8,16,-16,24,-24])add(origin[0]+dx,origin[1]+dy);
                }
                const score=box=>segments.filter(segment=>crosses(box,segment,label.labelAngle ? .25 : 2)).length*1e6+dots.filter(dot=>overlaps(box,dot)).length*1e6+placed.filter(other=>overlaps(box,other)).length*1e6+Math.hypot(box.x+width/2-origin[0],box.y+height/2-origin[1]);
                for(const box of candidates){
                    if(box.x<0||box.y<0||box.x+width>w||box.y+height>h)continue;
                    const cost=score(box);
                    if(!best||cost<best.cost)best={...box,fontSize,cost};
                }
                if(best&&best.cost<1e6)break;
            }
            if(!best||best.cost>=1e6){
                const fontSize=Math.max(8,original*.55),width=fontSize*widthFactor,height=fontSize*1.1;
                // Very small or degenerate figures have no free interior for an annotation.
                const gap=stroke/2+6;
                for(const [x,y] of [[w+gap,origin[1]-height/2],[-width-gap,origin[1]-height/2],[origin[0]-width/2,h+gap],[origin[0]-width/2,-height-gap]]){
                    const box={x,y,width,height},cost=segments.filter(segment=>crosses(box,segment)).length*1e6+placed.filter(other=>overlaps(box,other)).length*1e6+Math.hypot(x+width/2-origin[0],y+height/2-origin[1]);
                    if(!best||cost<best.cost)best={...box,fontSize,cost};
                }
            }
            if(best){Object.assign(label,{x:best.x,y:best.y,width:best.width,fontSize:best.fontSize,align:'center'});placed.push(best);}
        }
    }
    function primitives(type,w,h,options={}){
        if(Chemistry?.has(type))return Chemistry.primitives(type,w,h,options);
        const items=[];
        const line=(points,dash=false,closed=false)=>items.push({kind:'line',points:points.map((n,i)=>n*(i%2?h:w)),dash,closed});
        const ellipse=(x,y,rx,ry,dash=false)=>items.push({kind:'ellipse',x:x*w,y:y*h,rx:rx*w,ry:ry*h,dash});
        const arrow=(points,both=false)=>items.push({kind:'arrow',points:points.map((n,i)=>n*(i%2?h:w)),both});
        const text=(value,x,y)=>items.push({kind:'text',text:value,x:x*w,y:y*h,fontSize:Math.max(8,Math.min(14,Math.min(w,h)/12)),...(/^[rh\u03b1]$/.test(value)?{annotation:true}:{})});
        const arc=(cx,cy,rx,ry,a,b,dash=false)=>{
            const points=[];
            for(let i=0;i<=32;i++){
                const t=a+(b-a)*i/32;
                points.push(cx+rx*Math.cos(t),cy+ry*Math.sin(t));
            }
            line(points,dash);
        };
        if(options.vertices&&vertexDefaults[type]){
            line(options.vertices,false,type!=='angle');
            if(type==='plane')text('\u03b1',.16,.60);
            if(type==='angle'||type==='right-triangle'){
                const p=options.vertices,sx=options.scaleX||1,sy=options.scaleY||1,cx=p[2]*w,cy=p[3]*h;
                const ax=(p[0]-p[2])*w*sx,ay=(p[1]-p[3])*h*sy,bx=(p[4]-p[2])*w*sx,by=(p[5]-p[3])*h*sy;
                const r=Math.min(Math.max(.14*Math.min(w*sx,h*sy),((options.stroke||2)/2+2)/.36),Math.hypot(ax,ay)*.35,Math.hypot(bx,by)*.35);
                angleMarker(items,[cx,cy],[ax,ay],[bx,by],r,options);
            }
        }else switch(type){
        case 'rect': line([0,0,1,0,1,1,0,1],false,true); break;
        case 'circle':
            ellipse(.5,.5,.5,.5);
            if(options.showRadius){line([.5,.5,1,.5],true);items.at(-1).dimension=true;text('r',.72,.53);Object.assign(items.at(-1),{dimension:true,labelSegment:[.5*w,.5*h,w,.5*h]});}
            break;
        case 'triangle': line([.5,.05,.95,.95,.05,.95],false,true); break;
        case 'right-triangle': {
            line([.06,.06,.06,.94,.94,.94],false,true);
            const sx=options.scaleX||1,sy=options.scaleY||1,r=Math.min(.35*Math.min(w*sx,h*sy),Math.max(.14*Math.min(w*sx,h*sy),((options.stroke||2)/2+2)/.36));
            angleMarker(items,[.06*w,.94*h],[0,-h*sy],[w*sx,0],r,options);break;
        }
        case 'square': line([.08,.08,.92,.08,.92,.92,.08,.92],false,true); break;
        case 'diamond': line([.5,.04,.96,.5,.5,.96,.04,.5],false,true); break;
        case 'parallelogram': line([.25,.08,.96,.08,.75,.92,.04,.92],false,true); break;
        case 'trapezoid': line([.25,.08,.75,.08,.96,.92,.04,.92],false,true); break;
        case 'right-trapezoid': line([.08,.08,.65,.08,.96,.92,.08,.92],false,true); break;
        case 'angle': {
            line([.92,.88,.08,.88,.67,.08]);
            // Compensate for nonuniform live transforms so the angle marker stays circular.
            const sx=options.scaleX||1,sy=options.scaleY||1,r=.25*Math.min(w*sx,h*sy);
            angleMarker(items,[.08*w,.88*h],[.59*w*sx,-.8*h*sy],[.84*w*sx,0],r,options);break;
        }
        case 'double-arrow': arrow([.04,.5,.96,.5],true); break;
        case 'number-line':
            arrow([.04,.5,.96,.5],true);
            if(options.xStep){
                for(let x=28;x<w-12;x+=28){
                    line([x/w,.42,x/w,.58]);text(String(Number(((x-w/2)/28*options.xStep).toFixed(4))).replace('.',','),(x-4)/w,.68);
                }
            }else for(let i=-3;i<=3;i++){
                const x=.5+i*.12; line([x,.44,x,.56]); text(String(i),x-.015,.61);
            }
            text('x',.96,.62); break;
        case 'axes':
            if(options.xStep){
                const label=n=>options.xUnit==='pi'?piLabel(n):String(Number(n.toFixed(4))).replace('.',',');
                const yLabel=n=>String(Number(n.toFixed(4))).replace('.',',');
                const cx=w/2,cy=h/2;
                let longest=0;for(let x=28;x<w-12;x+=28)longest=Math.max(longest,label((x-cx)/28*options.xStep).length);
                const every=options.xUnit==='pi'?1:Math.max(1,Math.ceil((longest*6+4)/28));
                arrow([0,.5,1,.5]);arrow([.5,1,.5,0]);
                for(let x=28;x<w-12;x+=28){
                    if(x===cx)continue;
                    line([x/w,(cy-4)/h,x/w,(cy+4)/h]);
                    if(Math.round((x-cx)/28)%every===0){
                        const value=label((x-cx)/28*options.xStep),width=options.xUnit==='pi'?28:Math.max(40,value.length*8);
                        text(value,(x-width/2)/w,(cy+9)/h);Object.assign(items.at(-1),{width,align:'center',...(options.xUnit==='pi'?{fontSize:10}:{})});
                    }
                }
                for(let y=28;y<h-12;y+=28){
                    if(y===cy)continue;
                    line([(cx-4)/w,y/h,(cx+4)/w,y/h]);
                    const value=yLabel((cy-y)/28*(options.yStep||1)),width=Math.max(40,value.length*8);
                    text(value,(cx-10-width)/w,(y-6)/h);Object.assign(items.at(-1),{width,align:'right'});
                }
                text('0',(cx-17)/w,(cy+9)/h);text(options.xAxisLabel||'x',(w-Math.max(12,(options.xAxisLabel||'x').length*8))/w,(cy-24)/h);text(options.yAxisLabel||'y',Math.min(cx+9,w-(options.yAxisLabel||'y').length*8)/w,0);
                if(Math.abs(h/56*options.yStep-1)<.00001){text('1',(cx-25)/w,0);text('-1',(cx-28)/w,(h-14)/h);}
            } else {
                arrow([.04,.5,.96,.5]); arrow([.5,.96,.5,.04]);
                for(let i=-3;i<=3;i++){
                    if(!i) continue;
                    const t=.5+i*.12; line([t,.48,t,.52]); line([.48,t,.52,t]);
                    text(String(i),t-.015,.55); text(String(-i),.42,t-.025);
                }
                text('0',.44,.55); text(options.xAxisLabel||'x',Math.min(.96,1-(options.xAxisLabel||'x').length*8/w),.5-24/h); text(options.yAxisLabel||'y',Math.min(.54,1-(options.yAxisLabel||'y').length*8/w),.01);
            }
            break;
        case 'cube': case 'cuboid':
            line([.08,.32,.70,.32,.70,.93,.08,.93],false,true);
            line([.08,.32,.30,.09,.92,.09,.92,.70,.70,.93]); line([.70,.32,.92,.09]);
            line([.30,.09,.30,.70,.92,.70],true); line([.08,.93,.30,.70],true);
            if(options.diagonal){line([.70,.32,.30,.70],true);items.at(-1).diagonal=true;}break;
        case 'prism':
            line([.10,.90,.70,.90,.40,.30],false,true);
            line([.10,.90,.30,.70,.60,.10,.90,.70,.70,.90]); line([.40,.30,.60,.10]);
            line([.30,.70,.90,.70],true); break;
        case 'pyramid':
            line([.12,.92,.72,.92,.90,.66]);line([.90,.66,.30,.66,.12,.92],true);
            line([.12,.92,.51,.06,.72,.92]);line([.51,.06,.90,.66]);line([.51,.06,.30,.66],true);break;
        case 'sector': {
            const degrees=Number.isFinite(options.sectorAngle)?Math.max(1,Math.min(359,options.sectorAngle)):90,half=degrees*Math.PI/360,start=(options.sectorStart||0)*Math.PI/180;
            const r=Math.min(w,h)/2,cx=w/2,cy=h/2;
            const count=Math.max(16,Math.ceil(degrees/3)),points=[cx,cy];
            for(let i=0;i<=count;i++){const a=start+2*half*i/count;points.push(cx+r*Math.cos(a),cy+r*Math.sin(a));}
            items.push({kind:'line',points,closed:true,sectorBoundary:true});
            if(options.showAngle){
                const markerRadius=r*.24,inner=[];for(let i=0;i<=count;i++){const a=start+2*half*i/count;inner.push(cx+markerRadius*Math.cos(a),cy+markerRadius*Math.sin(a));}
                if(degrees===90)angleMarker(items,[cx,cy],[Math.cos(start),Math.sin(start)],[Math.cos(start+2*half),Math.sin(start+2*half)],markerRadius,{},true);
                else items.push({kind:'line',points:inner,dimension:true});
                const value=String(degrees).replace('.',',')+'\u00b0',fontSize=Math.max(8,Math.min(14,r*.075)),width=fontSize*(value.length*.62+.4),labelAngle=start+half,labelRadius=markerRadius*.62;
                items.push({kind:'text',text:value,x:cx+labelRadius*Math.cos(labelAngle)-width/2,y:cy+labelRadius*Math.sin(labelAngle)-fontSize/2,fontSize,width,align:'center',dimension:true,annotation:true,labelAngle:{center:[cx,cy],angle:labelAngle,radius:markerRadius,spread:half}});
            }
            break;
        }
        case 'cylinder':
            ellipse(.5,.18,.4,.13); line([.1,.18,.1,.82]); line([.9,.18,.9,.82]);
            arc(.5,.82,.4,.13,0,Math.PI); arc(.5,.82,.4,.13,Math.PI,Math.PI*2,true); break;
        case 'cone':
            line([.1,.82,.5,.05,.9,.82]); arc(.5,.82,.4,.13,0,Math.PI);
            arc(.5,.82,.4,.13,Math.PI,Math.PI*2,true); break;
        case 'sphere':
            ellipse(.5,.5,.44,.44); ellipse(.5,.5,.16,.44);
            arc(.5,.5,.44,.15,0,Math.PI); arc(.5,.5,.44,.15,Math.PI,Math.PI*2,true); break;
        case 'plane':
            line([.20,.20,.96,.20,.80,.80,.04,.80],false,true);text('\u03b1',.16,.60);break;
        }
        const quad=type==='rect'?[0,0,1,0,1,1,0,1]:type==='square'?[.08,.08,.92,.08,.92,.92,.08,.92]:vertexDefaults[type]?.length===8?vertices(type,options):null;
        if(quad)for(const [flag,a,b] of [['diagonal',0,4],['diagonal2',2,6]])if(options[flag]){
            line([quad[a],quad[a+1],quad[b],quad[b+1]]);items.at(-1).diagonal=true;
        }
        if(type==='right-trapezoid'){
            const p=vertices(type,options),sx=options.scaleX||1,sy=options.scaleY||1,center=[p[6]*w,p[7]*h];
            const a=[(p[0]-p[6])*w*sx,(p[1]-p[7])*h*sy],b=[(p[4]-p[6])*w*sx,(p[5]-p[7])*h*sy];
            const radius=Math.min(.3*Math.min(w*sx,h*sy),Math.max(.1*Math.min(w*sx,h*sy),((options.stroke||2)/2+2)/.36));
            if(Math.abs(a[0]*b[0]+a[1]*b[1])<.001*Math.hypot(...a)*Math.hypot(...b))angleMarker(items,center,a,b,radius,options,true);
        }
        if(options.showHeight&&heightShapes.includes(type)){
            const height=altitude(type,w,h,options);
            if(height){
                const {start,foot,base}=height,dx=start[0]-foot[0],dy=start[1]-foot[1],length=Math.hypot(dx,dy),baseLength=Math.hypot(base[2]-base[0],base[3]-base[1]);
                const ux=dx/length,uy=dy/length;
                let bx=(base[2]-base[0])/baseLength,by=(base[3]-base[1])/baseLength;
                if(((base[0]+base[2])/2-foot[0])*bx+((base[1]+base[3])/2-foot[1])*by<0){bx=-bx;by=-by;}
                const baseRoom=Math.max((base[0]-foot[0])*bx+(base[1]-foot[1])*by,(base[2]-foot[0])*bx+(base[3]-foot[1])*by);
                const size=Math.min(Math.max(10,((options.stroke||2)/2+2)/.36),length*.35,baseRoom*.55);
                items.push({kind:'line',points:[...start,...foot],dash:true,dimension:true,altitude:true});
                angleMarker(items,foot,[ux,uy],[bx,by],size,{},true);
                const fontSize=Math.max(8,Math.min(14,Math.min(w,h)/12));
                items.push({kind:'text',text:'h',x:Math.max(0,Math.min(w-fontSize,(start[0]+foot[0])/2+uy*8)),y:Math.max(0,Math.min(h-fontSize,(start[1]+foot[1])/2-ux*8)),fontSize,dimension:true,annotation:true,labelSegment:[...start,...foot]});
            }
        }
        if(['cube','cuboid'].includes(type)&&options.perspective==='left'){
            for(const item of items)if(item.points)item.points=item.points.map((n,i)=>i%2?n:w-n);
        }
        if(['cylinder','cone','sphere'].includes(type)){
            const start=items.length;
            if(type==='sphere'){
                if(options.showRadius??options.dimensions){line([.5,.5,.94,.5],true);text('r',.70,.52);items.at(-1).labelSegment=[.5*w,.5*h,.94*w,.5*h];}
            }else{
                const top=type==='cone'?.05:.18;
                if(options.showHeight??options.dimensions){line([.5,top,.5,.82],true);text('h',.53,.44);items.at(-1).labelSegment=[.5*w,top*h,.5*w,.82*h];}
                if(options.showRadius??options.dimensions){line([.5,.82,.9,.82],true);text('r',.70,.84);items.at(-1).labelSegment=[.5*w,.82*h,.9*w,.82*h];}
                if((options.showRadius??options.dimensions)&&(options.showHeight??options.dimensions))angleMarker(items,[.5*w,.82*h],[0,-1],[1,0],Math.min(Math.max(12,((options.stroke||2)/2+2)/.36),.28*w,(.82-top)*h*.35),{},true);
            }
            items.slice(start).forEach(item=>{item.dimension=true;});
        }
        labelLayout(items,w,h,options.stroke||2);
        return items;
    }
    function icon(type){
        if(type==='sector'){
            const arc=Array.from({length:17},(_,i)=>{const a=-Math.PI/2+i*Math.PI/32;return [4+16*Math.cos(a),20+16*Math.sin(a)].join(',');}).join(' ');
            return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="miter" aria-hidden="true"><polygon points="4,20 ${arc}"/><path d="M4 15 A5 5 0 0 1 9 20"/></svg>`;
        }
        let items=type==='rect'?[{kind:'line',points:[2,5,22,5,22,19,2,19],closed:true}]
            :type==='circle'?[{kind:'ellipse',x:12,y:12,rx:9,ry:9}]
            :type==='number-line'?[{kind:'arrow',points:[2,12,22,12],both:true},...[7,12,17].map(x=>({kind:'line',points:[x,9,x,15]}))]
            :type==='arrow'||type==='vector'?[{kind:'arrow',points:[3,21,21,3]}]
            :type==='cuboid'?primitives(type,24,15).map(item=>item.points?{...item,points:item.points.map((n,i)=>n+(i%2?4:0))}:item):primitives(type,24,24);
        const markup=items.filter(item=>item.kind!=='text').map(item=>{
            if(item.kind==='ellipse')return `<ellipse cx="${item.x}" cy="${item.y}" rx="${item.rx}" ry="${item.ry}"${item.filled?' fill="currentColor" stroke="none"':''}/>`;
            const points=item.points.map((n,i)=>`${n}${i%2?' ':','}`).join('').trim();
            let output=`<${item.closed?'polygon':'polyline'} points="${points}"${item.dash?' stroke-dasharray="2 2"':''}/>`;
            if(item.kind==='arrow'){
                const ends=[[item.points.at(-4),item.points.at(-3),item.points.at(-2),item.points.at(-1)]];
                if(item.both)ends.push([item.points[2],item.points[3],item.points[0],item.points[1]]);
                ends.forEach(([x,y,ex,ey])=>{
                    const angle=Math.atan2(ey-y,ex-x),size=3;
                    output+=`<polyline points="${ex-size*Math.cos(angle-.5)},${ey-size*Math.sin(angle-.5)} ${ex},${ey} ${ex-size*Math.cos(angle+.5)},${ey-size*Math.sin(angle+.5)}"/>`;
                });
            }
            return output;
        }).join('');
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="miter" stroke-linecap="butt" aria-hidden="true">${markup}${type==='vector'?'<text x="3" y="10" fill="currentColor" stroke="none" font-size="10" font-family="Georgia" font-style="italic">v</text>':''}</svg>`;
    }
    function graphPreview(kind){
        const functions={linear:x=>.5*x,quadratic:x=>.45*x*x-1,polynomial:x=>.15*x*x*x-.6*x,sin:Math.sin,cos:Math.cos,tan:Math.tan,cot:x=>1/Math.tan(x),
            homographic:x=>1/x,exponential:x=>2**x,logarithmic:Math.log2};
        const f=functions[kind];if(!f)return '';
        const paths=[];let path='';
        for(let i=0;i<=160;i++){
            const x=-Math.PI+i*Math.PI/80,y=f(x),px=80+x*22,py=36-y*15;
            if(!Number.isFinite(y)||Math.abs(y)>1.95){if(path)paths.push(path);path='';continue;}
            path+=(path?' L':'M')+px.toFixed(2)+' '+py.toFixed(2);
        }
        if(path)paths.push(path);
        const asymptotes=['tan','cot'].includes(kind)?(kind==='tan'?[-Math.PI/2,Math.PI/2]:[-Math.PI,0,Math.PI]).map(x=>`<path d="M${80+x*22} 5V66" stroke="#8b96a7" stroke-dasharray="3 3"/>`).join(''):'';
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 72" aria-hidden="true"><path d="M8 36H152M80 68V4" fill="none" stroke="#96a3b3" stroke-width="1"/>${asymptotes}${paths.map(d=>`<path d="${d}" fill="none" stroke="#245e99" stroke-width="2.5"/>`).join('')}</svg>`;
    }
    return {types,vertices,heightShapes,altitude,primitives,piLabel,icon,graphPreview};
});
