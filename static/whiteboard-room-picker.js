(function(){
    'use strict';
    window.DSWhiteboardRoomPicker={bind(options){
        const $=id=>document.getElementById(id),list=$('studentList'),button=$('boardSelect'),menu=$('boardPickerMenu'),choices=$('boardChoices');
        const date=new Intl.DateTimeFormat('pl-PL',{weekday:'long',day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Warsaw'});
        let studentSignature='',roomSignature='';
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
        list.addEventListener('click',event=>{const item=event.target.closest('[data-student]');if(item&&!item.disabled)void options.student(Number(item.dataset.student));});
        list.addEventListener('keydown',event=>{
            if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            const items=[...list.querySelectorAll('button:not([disabled])')],index=items.indexOf(document.activeElement);
            const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowRight'?1:-1)+items.length)%items.length;
            event.preventDefault();items[next]?.focus();items[next]?.click();
        });
        function students(values,owner,busy){
            const signature=JSON.stringify(values.map(({id,display_name})=>[id,display_name]));
            if(signature!==studentSignature){
                studentSignature=signature;list.replaceChildren();
                for(const student of values){
                    const item=document.createElement('button');item.type='button';item.dataset.student=student.id;item.textContent=student.display_name;
                    item.setAttribute('role','tab');list.appendChild(item);
                }
            }
            list.setAttribute('aria-busy',String(busy));
            for(const item of list.children){
                const active=Number(item.dataset.student)===owner,changed=item.getAttribute('aria-selected')!==String(active);
                if(item.disabled!==busy)item.disabled=busy;
                if(changed)item.setAttribute('aria-selected',String(active));
                if(item.tabIndex!==(active?0:-1))item.tabIndex=active?0:-1;
                if(active&&changed)item.scrollIntoView({block:'nearest',inline:'nearest'});
            }
        }
        function rooms(values,current,owner){
            const selected=values.find(room=>room.id===current);button.value=current||'';
            const signature=JSON.stringify([values.map(({id,title,created_at,total_bytes})=>[id,title,created_at,total_bytes]),current,owner]);
            if(signature===roomSignature)return;roomSignature=signature;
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
