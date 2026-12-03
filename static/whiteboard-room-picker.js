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
        let studentSignature='',roomSignature='',tabsSignature='',controlsBusy=false,topicEdit=null;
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
        for(const [id,action] of [['pickerNewBoard','newBoard'],['pickerDeleteBoard','deleteBoard']]){
            $(id).addEventListener('click',()=>{close();void options[action]();});
        }
        $('pickerRenameBoard').addEventListener('click',()=>{close();editTopic(button.value);});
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
        tabs.addEventListener('click',event=>{
            if(event.target.closest('.board-topic-editor'))return;
            const item=event.target.closest('[data-board-tab]');if(!item||item.disabled)return;
            if(item.getAttribute('aria-selected')!=='true'){if(event.detail<2)void options.board(item.dataset.boardTab);}
            else if(event.target.closest('strong'))editTopic(item.dataset.boardTab);
        });
        function renameTab(event){
            const item=event.target.closest('[data-board-tab]');
            if(!item||item.disabled||!options.canRename?.())return;
            event.preventDefault();event.stopPropagation();close();editTopic(item.dataset.boardTab);
        }
        tabs.addEventListener('dblclick',renameTab);
        tabs.addEventListener('keydown',event=>{
            if(event.target.closest('.board-topic-editor'))return;
            if(event.key==='F2'){renameTab(event);return;}
            if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            const items=[...tabs.querySelectorAll('[data-board-tab]:not([disabled])')],index=items.indexOf(document.activeElement);
            const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowRight'?1:-1)+items.length)%items.length;
            event.preventDefault();items[next]?.focus();items[next]?.click();
        });
        function closeTopic(focus=false){
            if(!topicEdit)return;
            const edit=topicEdit;topicEdit=null;edit.form.remove();delete edit.item.dataset.editing;
            if(focus&&edit.tab.isConnected)edit.tab.focus();
        }
        async function saveTopic(focus=false){
            const edit=topicEdit;if(!edit||edit.saving)return;
            const title=edit.input.value.trim();
            if(!title){edit.input.setCustomValidity('Podaj temat zajęć.');edit.input.reportValidity();return;}
            if(title===edit.original){closeTopic(focus);return;}
            edit.saving=true;edit.input.readOnly=true;edit.form.setAttribute('aria-busy','true');
            for(const control of edit.form.querySelectorAll('button'))control.disabled=true;
            try{
                await options.saveTopic(edit.key,title);
                if(topicEdit===edit)closeTopic(focus);
            }catch(error){
                if(topicEdit!==edit)return;
                edit.saving=false;edit.input.readOnly=false;edit.form.setAttribute('aria-busy','false');
                for(const control of edit.form.querySelectorAll('button'))control.disabled=false;
                edit.input.setAttribute('aria-invalid','true');edit.input.focus();options.error?.(error.message);
            }
        }
        function editTopic(key){
            if(!options.canRename?.()||controlsBusy)return;
            const tab=[...tabs.querySelectorAll('[data-board-tab]')].find(item=>item.dataset.boardTab===key);
            if(!tab||tab.disabled)return;
            if(topicEdit?.key===key){topicEdit.input.focus();return;}
            if(topicEdit?.saving)return;
            closeTopic();close();
            const item=tab.parentElement,form=document.createElement('form'),input=document.createElement('input');
            form.className='board-topic-editor';input.type='text';input.value=tab.children[0].textContent;input.maxLength=500;input.required=true;
            input.setAttribute('aria-label','Temat zajęć');input.autocomplete='off';form.appendChild(input);
            for(const [name,icon,action] of [['Zapisz temat','check',()=>saveTopic(true)],['Anuluj zmianę tematu','x',()=>closeTopic(true)]]){
                const control=document.createElement('button'),image=document.createElement('img');control.type='button';control.setAttribute('aria-label',name);control.title=name;
                image.src=`static/icons/board/${icon}.svg`;image.alt='';control.appendChild(image);control.addEventListener('click',action);form.appendChild(control);
            }
            topicEdit={key,item,tab,form,input,original:input.value,saving:false};item.dataset.editing='true';item.appendChild(form);
            form.addEventListener('submit',event=>{event.preventDefault();void saveTopic(true);});
            form.addEventListener('keydown',event=>{event.stopPropagation();if(event.key==='Escape'&&!topicEdit?.saving){event.preventDefault();closeTopic(true);}});
            form.addEventListener('focusout',event=>{if(!form.contains(event.relatedTarget))void saveTopic();});
            input.addEventListener('input',()=>{input.setCustomValidity('');input.removeAttribute('aria-invalid');});
            tab.scrollIntoView({block:'nearest',inline:'nearest'});input.focus();input.select();
        }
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
            for(const item of [...list.querySelectorAll('button'),...tabs.querySelectorAll('[data-board-tab]')])if(item.disabled!==busy)item.disabled=busy;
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
            if(topicEdit&&!visible.some(room=>room.id===topicEdit.key))closeTopic();
            const old=new Map([...tabs.children].map(item=>[item.dataset.boardKey,item]));
            const rows=visible.map(room=>{
                let wrapper=old.get(room.id),item=wrapper?.querySelector('[data-board-tab]');
                if(!wrapper){
                    wrapper=document.createElement('div');wrapper.className='board-tab-item';wrapper.dataset.boardKey=room.id;wrapper.setAttribute('role','presentation');
                    item=document.createElement('button');item.type='button';item.className='board-tab';item.dataset.boardTab=room.id;item.setAttribute('role','tab');
                    item.append(document.createElement('strong'),document.createElement('time'));wrapper.appendChild(item);
                }
                const active=room.id===current;item.setAttribute('aria-selected',String(active));item.tabIndex=active?0:-1;item.disabled=controlsBusy;
                const today=isToday(room.created_at);item.dataset.today=String(today);
                item.children[0].textContent=room.title;item.children[1].textContent=(today?'Dzisiaj · ':'')+shortDate.format(new Date(room.created_at));item.children[1].dateTime=room.created_at;
                item.title=`${room.title}\n${date.format(new Date(room.created_at))}`+(options.canRename?.()?'\nZmień temat: kliknij nagłówek, dwuklik lub F2':'');
                return wrapper;
            });
            if(rows.length!==tabs.children.length||rows.some((row,index)=>tabs.children[index]!==row))tabs.replaceChildren(...rows);
            tabs.hidden=!rows.length;
            rows.find(item=>item.querySelector('[aria-selected="true"]'))?.scrollIntoView({block:'nearest',inline:'nearest'});
        }
        function rooms(values,current,owner){
            const selected=values.find(room=>room.id===current);button.value=current||'';
            const signature=JSON.stringify([values.map(({id,title,created_at,total_bytes})=>[id,title,created_at,total_bytes]),current,owner,dayFormat.format(new Date())]);
            if(signature===roomSignature)return;roomSignature=signature;
            renderTabs(values,current,owner);
            $('boardPickerTitle').textContent=selected?.title||(owner?'Wybierz tablicę':'Wybierz ucznia');
            $('boardPickerDate').textContent=selected?date.format(new Date(selected.created_at)):values.length?`${values.length} tablic`:'Brak tablic';
            $('boardPickerCaption').textContent=owner?'Wszystkie zajęcia':'Wybierz ucznia';
            button.setAttribute('aria-label',selected?`Wybierz tablicę. ${selected.title}`:'Wybierz tablicę');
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
