(function(root,factory){
    const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardToolbar=api;
})(globalThis,function(){
    'use strict';
    const groups=['primary','extras','authoring'];
    function normalize(saved,defaults){
        const byId=new Map(defaults.map(item=>[item.id,item])),seen=new Set(),result=[];
        for(const entry of Array.isArray(saved?.items)?saved.items:[]){
            const original=byId.get(entry?.id);if(!original||seen.has(entry.id))continue;
            seen.add(entry.id);result.push({...original,group:original.fixed?original.group:groups.includes(entry.group)?entry.group:original.group,hidden:original.fixed?false:entry.hidden===true});
        }
        for(const item of defaults)if(!seen.has(item.id))result.push({...item});
        return {version:1,items:result};
    }
    function move(settings,id,direction){
        const items=settings.items.map(item=>({...item})),index=items.findIndex(item=>item.id===id);
        if(index<0||![1,-1].includes(direction))return settings;
        let next=index+direction;
        while(items[next]&&items[next].group!==items[index].group)next+=direction;
        if(items[next])[items[index],items[next]]=[items[next],items[index]];
        return {...settings,items};
    }
    function bind({userId,onChange}){
        const $=id=>document.getElementById(id),bar=document.querySelector('.board-toolbar'),dialog=$('toolbarSettings');
        const containers={primary:bar.querySelector('.primary-tools'),extras:$('drawingTools'),authoring:bar.querySelector('.authoring-tools')};
        const labels={primary:'Główne narzędzia',extras:'Dodatki',authoring:'Edycja'},nodes=new Map(),defaults=[];
        for(const [group,container] of Object.entries(containers))for(const element of container.children){
            if(element.hidden||element.tagName==='DATALIST')continue;
            const id=element.id||element.dataset.tool||element.dataset.lineStyle||(['widths','color-picker','history-tools'].find(name=>element.classList.contains(name)));
            if(!id)continue;
            nodes.set(id,element);defaults.push({id,group,hidden:false,fixed:['hand','pen'].includes(id),label:element.getAttribute('aria-label')||({widths:'Rozmiar narzędzia','color-picker':'Kolory','history-tools':'Cofnij i ponów'}[id])||id});
        }
        const key='dsBoardToolbar:1:'+userId;let saved;
        try{saved=JSON.parse(localStorage.getItem(key));}catch(_error){}
        let settings=normalize(saved,defaults);
        function apply(persist=true){
            for(const item of settings.items){
                const element=nodes.get(item.id);containers[item.group].appendChild(element);
                element.classList.toggle('user-tool-hidden',item.hidden);
                element.classList.toggle('mobile-extra',item.group==='primary'&&!item.fixed);
            }
            for(const [group,container] of Object.entries(containers))container.classList.toggle('user-tool-empty',!settings.items.some(item=>item.group===group&&!item.hidden));
            if(persist)try{localStorage.setItem(key,JSON.stringify(settings));}catch(_error){}
            onChange();
        }
        function iconButton(label,action,up=false){
            const button=document.createElement('button');button.type='button';button.className='icon-button'+(up?' move-tool-up':'');button.setAttribute('aria-label',label);button.dataset.tooltip=label;
            const image=document.createElement('img');image.src='static/icons/board/chevron-down.svg';image.alt='';button.append(image);button.addEventListener('click',action);return button;
        }
        function render(focusId){
            const root=$('toolbarSettingsItems');root.replaceChildren();
            for(const group of groups){
                const section=document.createElement('section'),heading=document.createElement('h3');heading.textContent=labels[group];section.append(heading);
                const items=settings.items.filter(item=>item.group===group);
                items.forEach((item,index)=>{
                    const row=document.createElement('div');row.className='toolbar-setting-row';row.dataset.item=item.id;
                    const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=!item.hidden;check.disabled=item.fixed;check.setAttribute('aria-label','Pokaż: '+item.label);
                    check.addEventListener('change',()=>{item.hidden=!check.checked;apply();});
                    const source=nodes.get(item.id).querySelector('img');
                    if(source){const icon=source.cloneNode();icon.alt='';label.append(icon);}
                    const text=document.createElement('span');text.textContent=item.label;label.prepend(check);label.append(text);
                    const destination=document.createElement('select');destination.setAttribute('aria-label','Sekcja: '+item.label);destination.disabled=item.fixed;
                    for(const name of groups){const option=document.createElement('option');option.value=name;option.textContent=labels[name];destination.append(option);}destination.value=group;
                    destination.addEventListener('change',()=>{item.group=destination.value;apply();render(item.id);});
                    const reorder=direction=>{settings=move(settings,item.id,direction);apply();render(item.id);};
                    const up=iconButton('Wyżej: '+item.label,()=>reorder(-1),true),down=iconButton('Niżej: '+item.label,()=>reorder(1));
                    up.disabled=index===0;down.disabled=index===items.length-1;
                    row.append(label,destination,up,down);section.append(row);
                });root.append(section);
            }
            if(focusId)root.querySelector('[data-item="'+focusId+'"] select')?.focus();
        }
        $('customizeToolbar').addEventListener('click',()=>{render();dialog.showModal();});
        $('resetToolbar').addEventListener('click',()=>{settings=normalize(null,defaults);apply();render();});
        $('closeToolbarSettings').addEventListener('click',()=>dialog.close());
        apply(false);
    }
    return {normalize,move,bind};
});
