(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.DSWhiteboardLaser=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const lifetime=1000,limit=96;
    function payload(points,id,sequence,now){
        const recent=points.filter(point=>now-point.t<lifetime).slice(-limit);
        return {id,sequence,points:recent.flatMap(point=>[point.x,point.y]),ages:recent.map(point=>Math.max(0,Math.round(now-point.t)))};
    }
    function segment(previous,a,b,last){
        const x=previous?(previous.x+a.x)/2:a.x,y=previous?(previous.y+a.y)/2:a.y;
        return `M${x} ${y}Q${a.x} ${a.y} ${(a.x+b.x)/2} ${(a.y+b.y)/2}`+(last?`L${b.x} ${b.y}`:'');
    }
    function create({element,view,onChange,clock=()=>performance.now()}){
        const document=element.ownerDocument,ns='http://www.w3.org/2000/svg',trails=new Map(),seen=new Map();
        let local=[],stroke='',sequence=0,frame=0,lastSent=0,clearTimer,active=false;
        const node=(name,attrs)=>{const n=document.createElementNS(ns,name);Object.entries(attrs).forEach(([key,value])=>n.setAttribute(key,value));return n;};
        function group(key){
            if(trails.has(key))return trails.get(key);
            const group=node('g',{'data-laser':key}),path=()=>node('path',{fill:'none',stroke:'#ff3046','stroke-linecap':'round','stroke-linejoin':'round','vector-effect':'non-scaling-stroke'});
            const glow=Array.from({length:12},path),paths=Array.from({length:12},path),halo=node('circle',{fill:'#ff3046'}),head=node('circle',{fill:'#ff3046'}),core=node('circle',{fill:'white','data-laser-core':'true'});
            [...glow,...paths,halo,head,core].forEach(part=>group.appendChild(part));element.appendChild(group);
            const trail={group,paths,glow,halo,head,core,points:[]};trails.set(key,trail);return trail;
        }
        function render(){
            frame=0;const now=clock(),v=view();
            for(const [key,trail] of trails){
                trail.points=trail.points.filter((point,i)=>now-point.t<lifetime||key==='local'&&active&&i===trail.points.length-1);
                if(!trail.points.length){trail.group.remove();trails.delete(key);continue;}
                trail.group.setAttribute('transform',`translate(${v.x} ${v.y}) scale(${v.scale})`);
                const buckets=Array.from({length:12},()=>[]);
                for(let i=1;i<trail.points.length;i++){
                    const a=trail.points[i-1],b=trail.points[i],bucket=Math.max(0,Math.min(11,Math.floor((now-b.t)/lifetime*12)));
                    buckets[bucket].push(segment(trail.points[i-2],a,b,i===trail.points.length-1));
                }
                trail.paths.forEach((path,i)=>{
                    const life=1-i/12,d=buckets[i].join('');path.setAttribute('d',d);path.setAttribute('stroke-width',String(.75+life*3.5));path.setAttribute('opacity',String(life**1.5*.95));
                    trail.glow[i].setAttribute('d',d);trail.glow[i].setAttribute('stroke-width',String(2+life*5));trail.glow[i].setAttribute('opacity',String(life**2*.16));
                });
                const last=trail.points.at(-1),opacity=key==='local'&&active?1:Math.max(0,1-(now-last.t)/lifetime);
                for(const [part,r,alpha] of [[trail.halo,8,.18],[trail.head,3.8,1],[trail.core,1.5,1]]){
                    part.setAttribute('cx',last.x);part.setAttribute('cy',last.y);part.setAttribute('r',r/v.scale);part.setAttribute('opacity',String(opacity*alpha));
                }
            }
            if([...trails].some(([key,trail])=>!(key==='local'&&active&&trail.points.length===1)))frame=requestAnimationFrame(render);
        }
        const schedule=()=>{if(!frame)frame=requestAnimationFrame(render);};
        function send(force=false){
            const now=clock();if(!force&&now-lastSent<40)return;lastSent=now;
            onChange(payload(local,stroke,++sequence,now));clearTimeout(clearTimer);
            clearTimer=setTimeout(()=>{if(!active)onChange(null);},lifetime+30);
        }
        function add(point){
            const now=clock(),last=local.at(-1);
            if(last&&Math.hypot(last.x-point.x,last.y-point.y)<.5)return;
            local.push({...point,t:now});local=local.filter(point=>now-point.t<lifetime).slice(-limit);
            group('local').points=local.slice();schedule();send();
        }
        return {
            start(point){active=true;local=[];stroke=crypto.randomUUID();sequence=0;add(point);send(true);},
            move(point){if(active)add(point);},
            finish(){if(!active)return;active=false;const last=local.at(-1);if(last)last.t=clock();send(true);schedule();},
            receive(frames){
                const present=new Set();
                for(const peer of frames){
                    present.add(peer.client_id);const value=peer.laser;if(!value)continue;
                    const token=value.id+':'+value.sequence;if(seen.get(peer.client_id)===token)continue;seen.set(peer.client_id,token);
                    const now=clock(),age=peer.laser_age||0,points=[];
                    for(let i=0;i<value.points.length;i+=2){const elapsed=(value.ages[i/2]||0)+age;if(elapsed<lifetime)points.push({x:value.points[i],y:value.points[i+1],t:now-elapsed});}
                    if(points.length)group(peer.client_id).points=points;
                }
                for(const key of seen.keys())if(!present.has(key))seen.delete(key);
                schedule();
            },
            updateView:schedule,
            clear(){active=false;local=[];clearTimeout(clearTimer);if(frame)cancelAnimationFrame(frame);frame=0;trails.clear();seen.clear();element.replaceChildren();}
        };
    }
    return {create,payload,segment,lifetime,limit};
});
