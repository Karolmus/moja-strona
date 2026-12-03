(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardChemistry=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const templates=[
        {id:'chem-benzene',name:'Benzen',group:'Aromatyczne'},
        {id:'chem-aromatic',name:'Pierścień aromatyczny',group:'Aromatyczne'},
        {id:'chem-toluene',name:'Toluen',group:'Aromatyczne'},
        {id:'chem-ethylbenzene',name:'Etylobenzen',group:'Aromatyczne'},
        {id:'chem-styrene',name:'Styren',group:'Aromatyczne'},
        {id:'chem-naphthalene',name:'Naftalen',group:'Aromatyczne'},
        {id:'chem-chain',name:'Łańcuch',group:'Łańcuchowe',chain:true},
        {id:'chem-alkene',name:'Alken',group:'Łańcuchowe',chain:true},
        {id:'chem-alkyne',name:'Alkin',group:'Łańcuchowe',chain:true},
        {id:'chem-branched',name:'Rozgałęziony',group:'Łańcuchowe',chain:true,min:3},
        {id:'chem-cyclopentane',name:'Cyklopentan',group:'Cykliczne'},
        {id:'chem-cyclohexane',name:'Cykloheksan',group:'Cykliczne'},
        {id:'chem-test-tube',name:'Probówka',group:'Szkło laboratoryjne',glass:true,width:72,height:180},
        {id:'chem-beaker',name:'Zlewka',group:'Szkło laboratoryjne',glass:true,width:156,height:156},
        {id:'chem-erlenmeyer',name:'Kolba stożkowa',group:'Szkło laboratoryjne',glass:true,width:160,height:188},
        {id:'chem-round-flask',name:'Kolba kulista',group:'Szkło laboratoryjne',glass:true,width:156,height:204},
        {id:'chem-volumetric-flask',name:'Kolba miarowa',group:'Szkło laboratoryjne',glass:true,width:100,height:216},
        {id:'chem-cylinder',name:'Cylinder miarowy',group:'Szkło laboratoryjne',glass:true,width:92,height:220},
        {id:'chem-burette',name:'Biureta',group:'Szkło laboratoryjne',glass:true,width:80,height:240},
        {id:'chem-pipette',name:'Pipeta',group:'Szkło laboratoryjne',glass:true,width:64,height:230},
        {id:'chem-funnel',name:'Lejek',group:'Szkło laboratoryjne',glass:true,width:160,height:170}
    ];
    const definitions=new Map(templates.map(item=>[item.id,item]));
    const elements='H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split(' ');
    function element(symbol){
        const name=typeof symbol==='string'?elements.find(item=>item.toLowerCase()===symbol.trim().toLowerCase()):undefined;
        return name?{symbol:name,atomicNumber:elements.indexOf(name)+1}:null;
    }
    function isotope(symbol,mass){
        const atom=element(symbol);if(!atom)throw new Error('Wpisz poprawny symbol pierwiastka.');
        ({symbol}=atom);const {atomicNumber}=atom;
        if(!Number.isInteger(mass)||mass<atomicNumber||mass>400)throw new Error('Liczba masowa A musi być całkowita, nie mniejsza niż Z i nie większa niż 400.');
        const padding=String(mass).length-String(atomicNumber).length;
        const lower=(padding?'\\phantom{'+ '0'.repeat(padding)+'}':'')+atomicNumber;
        return {symbol,mass,atomicNumber,tex:`{}^{${mass}}_{${lower}}\\mathrm{${symbol}}`};
    }
    const has=type=>definitions.has(type);
    function model(type,carbons=6){
        const definition=definitions.get(type);if(!definition||definition.glass)throw new Error('Nieznany szablon cząsteczki.');
        const atoms=[],bonds=[],circles=[];
        const atom=(x,y)=>(atoms.push([x,y]),atoms.length-1);
        const bond=(a,b,order=1,center=null)=>bonds.push({a,b,order,center});
        if(definition.chain){
            if(!Number.isInteger(carbons)||carbons<(definition.min||2)||carbons>12)throw new Error('Nieprawidłowa długość łańcucha.');
            atom(0,0);
            for(let i=0;i<carbons-1;i++){
                const angle=type==='chem-alkyne'?(i<=2?0:(i%2?Math.PI/3:0)):(i%2? -Math.PI/6:Math.PI/6);
                const last=atoms.at(-1),next=atom(last[0]+Math.cos(angle),last[1]+Math.sin(angle));
                bond(next-1,next,i===Math.min(1,carbons-2)?type==='chem-alkene'?2:type==='chem-alkyne'?3:1:1);
            }
            if(type==='chem-branched'){const p=atoms[1];bond(1,atom(p[0],p[1]+1));}
        }else{
            const count=type==='chem-cyclopentane'?5:6,radius=1/(2*Math.sin(Math.PI/count));
            for(let i=0;i<count;i++){const angle=-Math.PI/2+i*Math.PI*2/count;atom(radius*Math.cos(angle),radius*Math.sin(angle));}
            if(type==='chem-naphthalene'){
                const shift=Math.sqrt(3),other=[atom(shift,-1),atom(shift+Math.sqrt(3)/2,-.5),atom(shift+Math.sqrt(3)/2,.5),atom(shift,1)];
                const outline=[0,1,...other,2,3,4,5];
                for(let i=0;i<outline.length;i++){
                    const a=outline[i],b=outline[(i+1)%outline.length],center=(atoms[a][0]+atoms[b][0])/2>Math.sqrt(3)/2?[shift,0]:[0,0];
                    bond(a,b,i%2?1:2,center);
                }
                bond(1,2);
            }else{
                const cyclic=type==='chem-cyclopentane'||type==='chem-cyclohexane';
                for(let i=0;i<count;i++)bond(i,(i+1)%count,cyclic?1:type==='chem-aromatic'?1.5:i%2?1:2,[0,0]);
                if(type==='chem-aromatic')circles.push({x:0,y:0,r:.58});
                if(['chem-toluene','chem-ethylbenzene','chem-styrene'].includes(type)){
                    const p=atoms[1],a=atom(p[0]+Math.sqrt(3)/2,p[1]-.5);bond(1,a);
                    if(type!=='chem-toluene')bond(a,atom(atoms[a][0]+Math.sqrt(3)/2,atoms[a][1]+.5),type==='chem-styrene'?2:1);
                }
            }
        }
        const xs=atoms.map(p=>p[0]),ys=atoms.map(p=>p[1]);
        return {atoms,bonds,circles,x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(.5,Math.max(...ys)-Math.min(...ys))};
    }
    function size(type,carbons=6){
        const definition=definitions.get(type);if(definition?.glass)return{width:definition.width,height:definition.height};
        const value=model(type,carbons);return{width:Math.round(value.width*56+24),height:Math.round(value.height*56+24)};
    }
    function glassPrimitives(type,width,height){
        const items=[],line=points=>items.push({kind:'line',points:points.map((n,i)=>n*(i%2?height:width))});
        const ellipse=(x,y,rx,ry)=>items.push({kind:'ellipse',x:x*width,y:y*height,rx:rx*width,ry:ry*height});
        const arc=(x,y,rx,ry,start,end)=>{const points=[];for(let i=0;i<=32;i++){const a=start+(end-start)*i/32;points.push(x+rx*Math.cos(a),y+ry*Math.sin(a));}line(points);};
        const curve=(a,b,c,d)=>{const points=[];for(let i=0;i<=24;i++){const t=i/24,s=1-t;points.push(s*s*s*a[0]+3*s*s*t*b[0]+3*s*t*t*c[0]+t*t*t*d[0],s*s*s*a[1]+3*s*s*t*b[1]+3*s*t*t*c[1]+t*t*t*d[1]);}line(points);};
        const ticks=(x,y,step,count,direction=1)=>{for(let i=0;i<count;i++)line([x,y+i*step,x+direction*(i%2?.09:.15),y+i*step]);};
        switch(type){
        case 'chem-test-tube':
            ellipse(.5,.09,.19,.025);line([.31,.09,.31,.76]);line([.69,.09,.69,.76]);arc(.5,.76,.19,.17,0,Math.PI);break;
        case 'chem-beaker':
            line([.16,.12,.16,.84]);curve([.16,.84],[.16,.92],[.2,.92],[.27,.92]);line([.27,.92,.68,.92]);
            curve([.68,.92],[.76,.92],[.78,.9],[.78,.84]);line([.78,.84,.78,.23,.89,.1,.83,.07,.71,.12,.16,.12]);
            ticks(.78,.32,.08,6,-1);break;
        case 'chem-erlenmeyer':
            ellipse(.5,.08,.1,.02);line([.4,.08,.4,.32,.11,.84]);curve([.11,.84],[.07,.92],[.13,.94],[.22,.94]);
            line([.22,.94,.78,.94]);curve([.78,.94],[.87,.94],[.93,.92],[.89,.84]);line([.89,.84,.6,.32,.6,.08]);break;
        case 'chem-round-flask': {
            const join=.64-.3*Math.sqrt(1-(.08/.39)**2),angle=Math.acos(.08/.39);
            ellipse(.5,.07,.08,.014);line([.42,.07,.42,join]);line([.58,.07,.58,join]);arc(.5,.64,.39,.3,-angle,Math.PI+angle);break;
        }
        case 'chem-volumetric-flask':
            ellipse(.5,.07,.06,.012);line([.44,.07,.44,.49]);line([.56,.07,.56,.49]);line([.4,.29,.6,.29]);
            curve([.44,.49],[.44,.64],[.18,.66],[.18,.81]);curve([.18,.81],[.18,.97],[.82,.97],[.82,.81]);
            curve([.82,.81],[.82,.66],[.56,.64],[.56,.49]);break;
        case 'chem-cylinder':
            ellipse(.5,.08,.14,.018);line([.36,.08,.36,.83,.44,.87,.44,.9]);line([.64,.08,.64,.83,.56,.87,.56,.9]);
            line([.44,.9,.18,.93,.18,.96,.82,.96,.82,.93,.56,.9]);ticks(.36,.19,.055,11);break;
        case 'chem-burette':
            ellipse(.5,.05,.07,.012);line([.43,.05,.43,.75,.47,.8,.47,.89,.5,.96,.53,.89,.53,.8,.57,.75,.57,.05]);
            ticks(.43,.13,.04,15, .55);line([.25,.81,.75,.81]);line([.46,.78,.54,.78,.54,.84,.46,.84,.46,.78]);line([.7,.76,.7,.86]);break;
        case 'chem-pipette':
            ellipse(.5,.05,.03,.008);line([.47,.05,.47,.34]);line([.53,.05,.53,.34]);line([.41,.2,.59,.2]);
            curve([.47,.34],[.47,.39],[.32,.4],[.32,.49]);curve([.32,.49],[.32,.59],[.47,.6],[.47,.65]);
            curve([.53,.34],[.53,.39],[.68,.4],[.68,.49]);curve([.68,.49],[.68,.59],[.53,.6],[.53,.65]);
            line([.47,.65,.47,.88,.5,.96,.53,.88,.53,.65]);break;
        case 'chem-funnel':
            ellipse(.5,.14,.42,.065);line([.08,.14,.44,.55,.44,.91,.56,.91,.56,.55,.92,.14]);break;
        }
        return items;
    }
    function primitives(type,width,height,options={}){
        if(definitions.get(type)?.glass)return glassPrimitives(type,width,height);
        const value=model(type,options.carbons??6),padding=Math.min(12,width*.08,height*.08),scale=Math.min((width-2*padding)/value.width,(height-2*padding)/value.height);
        const dx=(width-value.width*scale)/2-value.x*scale,dy=(height-value.height*scale)/2-value.y*scale,items=[];
        const line=(a,b)=>items.push({kind:'line',points:[a[0]*scale+dx,a[1]*scale+dy,b[0]*scale+dx,b[1]*scale+dy]});
        for(const bond of value.bonds){
            const a=value.atoms[bond.a],b=value.atoms[bond.b],vx=b[0]-a[0],vy=b[1]-a[1],length=Math.hypot(vx,vy),nx=-vy/length,ny=vx/length;
            const parallel=(offset,trim)=>line([a[0]+vx*trim+nx*offset,a[1]+vy*trim+ny*offset],[b[0]-vx*trim+nx*offset,b[1]-vy*trim+ny*offset]);
            if(bond.order===2&&bond.center){
                line(a,b);const direction=(bond.center[0]-(a[0]+b[0])/2)*nx+(bond.center[1]-(a[1]+b[1])/2)*ny;
                parallel(direction<0?-.16:.16,.18);
            }else if(bond.order===2){parallel(-.065,.04);parallel(.065,.04);}
            else{line(a,b);if(bond.order===3){parallel(-.11,.12);parallel(.11,.12);}}
        }
        for(const circle of value.circles)items.push({kind:'ellipse',x:circle.x*scale+dx,y:circle.y*scale+dy,rx:circle.r*scale,ry:circle.r*scale});
        return items;
    }
    function preview(type,carbons=6){
        const definition=definitions.get(type),native=size(type,carbons),scale=Math.min(108/native.width,64/native.height);
        const w=definition?.glass?native.width*scale:120,h=definition?.glass?native.height*scale:72;
        const items=primitives(type,w,h,{carbons});
        const markup=items.map(item=>item.kind==='ellipse'?`<ellipse cx="${item.x}" cy="${item.y}" rx="${item.rx}" ry="${item.ry}"/>`:`<polyline points="${item.points.map((n,i)=>n+(i%2?' ':',')).join('')}"/>`).join('');
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 72" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="miter" aria-hidden="true"><g transform="translate(${(120-w)/2} ${(72-h)/2})">${markup}</g></svg>`;
    }
    return {templates,has,model,size,primitives,preview,element,isotope};
});
