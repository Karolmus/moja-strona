(function(){
    'use strict';
    const dayFormat=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Warsaw'});
    const isToday=(created,now=new Date())=>dayFormat.format(new Date(created))===dayFormat.format(now);
    function recentRooms(values,current){
        const sorted=[...values].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||String(b.id).localeCompare(String(a.id)));
        const visible=new Set(sorted.filter(room=>room.id!==current).slice(0,4).map(room=>room.id));
        if(sorted.some(room=>room.id===current))visible.add(current);
        return sorted.filter(room=>visible.has(room.id));
    }
    window.DSWhiteboardRoomPicker={recentRooms,isToday,bind(options){
        const $=id=>document.getElementById(id),list=$('studentList'),tabs=$('boardTabs'),button=$('boardSelect'),menu=$('boardPickerMenu'),choices=$('boardChoices');
        const date=new Intl.DateTimeFormat('pl-PL',{weekday:'long',day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Warsaw'});
        const shortDate=new Intl.DateTimeFormat('pl-PL',{weekday:'short',day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Warsaw'});
        let studentSignature='',roomSignature='',tabsSignature='',controlsBusy=false;
        const close=()=>{menu.hidden=true;button.setAttribute('aria-expanded','false');};
        button.addEventListener('click',()=>{menu.hidden=!menu.hidden;button.setAttribute('aria-expanded',String(!menu.hidden));if(!menu.hidden)(choices.querySelector('[aria-current="true"]')||choices.querySelector('button')||$('pickerNewBoard')).focus();});
        document.addEventListener('pointerdown',event=>{
            if(menu.hidden||event.target.closest('#boardPicker'))return;
            close();if(event.target.closest('#boardCanvas')){event.preventDefault();event.stopPropagation();}
        },true);
        menu.addEventListener('keydown',event=>{
            if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();button.focus();return;}
            if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
            const items=[...menu.querySelectorAll('button:not([hidden]):not([disabled])')],index=items.indexOf(document.activeElement);
            const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
            event.preventDefault();items[next]?.focus();
        });
        choices.addEventListener('click',event=>{
            const item=event.target.closest('[data-board]');if(!item)return;close();void options.board(item.dataset.board);
        });
        for(const [id,action] of [['pickerNewBoard','newBoard'],['pickerRenameBoard','renameBoard'],['pickerDeleteBoard','deleteBoard']]){
            $(id).addEventListener('click',()=>{close();void options[action]();});
        }
        list.addEventListener('click',event=>{
            const add=event.target.closest('[data-new-student-board]');
            if(add){if(!add.disabled)void options.quickNew(Number(add.dataset.newStudentBoard));return;}
            const item=event.target.closest('[data-student]');if(item&&!item.disabled)void options.student(Number(item.dataset.student));
        });
        list.addEventListener('keydown',event=>{
            if(!event.target.closest('[data-student]')||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            const items=[...list.querySelectorAll('[data-student]:not([disabled])')],index=items.indexOf(document.activeElement);
            const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowRight'?1:-1)+items.length)%items.length;
            event.preventDefault();items[next]?.focus();items[next]?.click();
        });
        tabs.addEventListener('click',event=>{const item=event.target.closest('[data-board-tab]');if(item&&!item.disabled&&item.getAttribute('aria-selected')!=='true')void options.board(item.dataset.boardTab);});
        tabs.addEventListener('keydown',event=>{
            if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            const items=[...tabs.querySelectorAll('button:not([disabled])')],index=items.indexOf(document.activeElement);
            const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowRight'?1:-1)+items.length)%items.length;
            event.preventDefault();items[next]?.focus();items[next]?.click();
        });
        function students(values,owner,busy){
            controlsBusy=busy;
            const signature=JSON.stringify(values.map(({id,display_name})=>[id,display_name]));
            if(signature!==studentSignature){
                studentSignature=signature;list.replaceChildren();
                for(const student of values){
                    const group=document.createElement('div');group.className='student-item';group.setAttribute('role','presentation');
                    const item=document.createElement('button');item.type='button';item.dataset.student=student.id;item.textContent=student.display_name;
                    item.title=student.display_name;item.setAttribute('role','tab');
                    const add=document.createElement('button'),icon=document.createElement('img');add.type='button';add.className='student-new-board';add.dataset.newStudentBoard=student.id;
                    const label=`Nowa tablica: ${student.display_name}`;add.setAttribute('aria-label',label);add.title=label;
                    icon.src='static/icons/board/plus.svg';icon.alt='';add.appendChild(icon);group.append(item,add);list.appendChild(group);
                }
            }
            if(list.getAttribute('aria-busy')!==String(busy))list.setAttribute('aria-busy',String(busy));
            for(const item of [...list.querySelectorAll('button'),...tabs.querySelectorAll('button')])if(item.disabled!==busy)item.disabled=busy;
            if(tabs.getAttribute('aria-busy')!==String(busy))tabs.setAttribute('aria-busy',String(busy));
            for(const item of list.querySelectorAll('[data-student]')){
                const active=Number(item.dataset.student)===owner,changed=item.getAttribute('aria-selected')!==String(active);
                if(changed)item.setAttribute('aria-selected',String(active));
                if(item.parentElement.dataset.selected!==String(active))item.parentElement.dataset.selected=String(active);
                const tabIndex=active||!owner&&Number(item.dataset.student)===values[0]?.id?0:-1;
                if(item.tabIndex!==tabIndex)item.tabIndex=tabIndex;
                if(active&&changed)item.scrollIntoView({block:'nearest',inline:'nearest'});
            }
        }
        function renderTabs(values,current,owner){
            const visible=recentRooms(values,current),signature=JSON.stringify([owner,current,dayFormat.format(new Date()),visible.map(({id,title,created_at})=>[id,title,created_at])]);
            if(signature===tabsSignature)return;tabsSignature=signature;
            const old=new Map([...tabs.children].map(item=>[item.dataset.boardTab,item]));
            const rows=visible.map(room=>{
                let item=old.get(room.id);
                if(!item){
                    item=document.createElement('button');item.type='button';item.className='board-tab';item.dataset.boardTab=room.id;item.setAttribute('role','tab');
                    item.append(document.createElement('strong'),document.createElement('time'));
                }
                const active=room.id===current;item.setAttribute('aria-selected',String(active));item.tabIndex=active?0:-1;item.disabled=controlsBusy;
                const today=isToday(room.created_at);item.dataset.today=String(today);
                item.children[0].textContent=room.title;item.children[1].textContent=(today?'Dzisiaj · ':'')+shortDate.format(new Date(room.created_at));item.children[1].dateTime=room.created_at;
                item.title=`${room.title}\n${date.format(new Date(room.created_at))}`;
                return item;
            });
            if(rows.length!==tabs.children.length||rows.some((row,index)=>tabs.children[index]!==row))tabs.replaceChildren(...rows);
            tabs.hidden=!rows.length;
            rows.find(item=>item.getAttribute('aria-selected')==='true')?.scrollIntoView({block:'nearest',inline:'nearest'});
        }
        function rooms(values,current,owner){
            const selected=values.find(room=>room.id===current);button.value=current||'';
            const signature=JSON.stringify([values.map(({id,title,created_at,total_bytes})=>[id,title,created_at,total_bytes]),current,owner,dayFormat.format(new Date())]);
            if(signature===roomSignature)return;roomSignature=signature;
            renderTabs(values,current,owner);
            $('boardPickerTitle').textContent=selected?.title||(owner?'Wybierz tablicę':'Wybierz ucznia');
            $('boardPickerDate').textContent=selected?date.format(new Date(selected.created_at)):values.length?`${values.length} tablic`:'Brak tablic';
            choices.replaceChildren();
            for(const room of values){
                const item=document.createElement('button'),topic=document.createElement('strong'),details=document.createElement('span');
                item.type='button';item.dataset.board=room.id;item.setAttribute('aria-current',String(room.id===current));
                topic.textContent=room.title;details.textContent=`${date.format(new Date(room.created_at))} · ${window.DSWhiteboardModel.formatBytes(room.total_bytes??room.storage_bytes??0)}`;
                item.append(topic,details);choices.appendChild(item);
            }
            $('pickerRenameBoard').hidden=$('pickerDeleteBoard').hidden=!selected;
        }
        return {students,rooms,close};
    }};
})();
