(function(){
    'use strict';
    window.DSWhiteboardHomework={bind({request,board,teacher,onSaved}){
        const $=id=>document.getElementById(id),dialog=$('homeworkDialog'),input=$('homeworkText'),save=$('saveHomework'),reload=$('reloadHomework'),error=$('homeworkError'),button=$('showHomework');
        let target='',version=0,baseline='',sequence=0,ready=false;
        let previous=null,previousFor='',previousSequence=0;const dismissed=new Set();
        let suggestionSequence=0,suggestionBusy=false,suggestion='',savedFor='';const suggested=new Set();
        async function tick(hourEnd,hour){
            const id=board(),key=id+':'+hour;
            if(!teacher||!id||!hourEnd||savedFor===id||suggestionBusy||suggested.has(key))return;
            suggestionBusy=true;const ticket=++suggestionSequence;
            try{
                const result=await request(`/api/boards/${encodeURIComponent(id)}/homework-suggestion`);
                if(ticket!==suggestionSequence||board()!==id)return;
                suggested.add(key);suggestion=result.suggestion||'';
                $('homeworkSuggestionText').textContent=suggestion;
                $('homeworkSuggestionNotice').hidden=!suggestion||savedFor===id;
            }catch(_failure){suggested.add(key);}
            finally{if(ticket===suggestionSequence)suggestionBusy=false;}
        }
        const busy=value=>{input.disabled=value||!ready;save.disabled=value||!ready;reload.disabled=value;dialog.setAttribute('aria-busy',String(value));};
        const read=value=>{$('homeworkReadout').textContent=value||'Brak pracy domowej.';};
        function showPrevious(value,id){
            previous=value;previousFor=id;
            $('previousHomeworkNotice').hidden=!value?.homework||dismissed.has(id);
            $('previousHomeworkText').textContent=value?.homework||'';
            const date=new Date(value?.created_at),when=Number.isFinite(date.getTime())?date.toLocaleDateString('pl-PL',{timeZone:'Europe/Warsaw'}):'';
            $('previousHomeworkTopic').textContent=[value?.title,when].filter(Boolean).join(' · ');
            $('previousHomeworkSection').hidden=!value;
            $('previousHomeworkReadout').textContent=value?.homework||'Brak pracy domowej.';
        }
        async function loadPrevious(){
            const id=board(),ticket=++previousSequence;if(!id)return;
            try{
                const result=await request(`/api/boards/${encodeURIComponent(id)}/info`);
                if(ticket!==previousSequence||board()!==id)return;
                showPrevious(result.previous_homework||null,id);sync(result.board);
            }catch(_error){if(ticket===previousSequence)showPrevious(null,id);}
        }
        function sync(room){
            if(room?.id===board()&&room.homework){savedFor=room.id;$('homeworkSuggestionNotice').hidden=true;}
            const hidden=!room?.id||!teacher&&!room.homework&&!(previousFor===room.id&&previous?.homework);
            if(button.hidden!==hidden)button.hidden=hidden;
            const label=teacher?(room?.homework?'Edytuj pracę domową':'Zadaj pracę domową'):'Praca domowa';
            if(button.getAttribute('aria-label')!==label){button.setAttribute('aria-label',label);button.dataset.tooltip=label;}
            if(dialog.open&&room?.id===target&&!teacher)read(room.homework);
        }
        async function load(){
            const ticket=++sequence,id=target;ready=false;error.textContent='';reload.hidden=true;busy(true);
            if(!teacher)$('homeworkReadout').textContent='Wczytywanie...';
            try{
                const result=await request(`/api/boards/${encodeURIComponent(id)}/info`);
                if(ticket!==sequence||!dialog.open||board()!==id)return;
                const room=result.board;version=room.homework_version;baseline=room.homework||'';input.value=baseline;read(baseline);
                showPrevious(result.previous_homework||null,id);
                $('homeworkTopic').textContent=room.title;ready=true;sync(room);
                if(teacher&&!baseline){
                    const draft=await request(`/api/boards/${encodeURIComponent(id)}/homework-suggestion`).catch(()=>null);
                    if(ticket===sequence&&dialog.open&&board()===id&&!input.value&&typeof draft?.suggestion==='string')input.value=draft.suggestion;
                }
            }catch(failure){
                if(ticket!==sequence)return;
                error.textContent=failure.message;reload.hidden=false;
            }finally{if(ticket===sequence){busy(false);if(ready&&teacher)input.focus();}}
        }
        function reset(){
            sequence++;target='';ready=false;baseline='';input.value='';error.textContent='';
            previousSequence++;showPrevious(null,'');
            suggestionSequence++;suggestionBusy=false;suggestion='';savedFor='';$('homeworkSuggestionNotice').hidden=true;
            if(dialog.open)dialog.close();sync(null);
        }
        function open(){
            const id=board();if(!id||dialog.open)return;
            target=id;baseline='';input.value='';$('homeworkTopic').textContent='';read('');
            input.hidden=!teacher;$('homeworkReadout').hidden=teacher;save.hidden=!teacher;
            $('closeHomework').textContent=teacher?'Anuluj':'Zamknij';
            dialog.showModal();void load();
        }
        $('homeworkForm').addEventListener('submit',async event=>{
            event.preventDefault();if(!teacher||!ready||save.disabled||!dialog.open)return;
            const id=target,ticket=++sequence,text=input.value;error.textContent='';reload.hidden=true;busy(true);
            try{
                const result=await request(`/api/boards/${encodeURIComponent(id)}/homework`,{method:'PATCH',body:JSON.stringify({homework:text,expected_version:version})});
                onSaved(result.board);
                if(ticket!==sequence)return;
                baseline=result.board.homework;dialog.close();
                savedFor=id;$('homeworkSuggestionNotice').hidden=true;
            }catch(failure){
                if(ticket!==sequence)return;
                error.textContent=failure.message;
                if(failure.status===409){ready=false;reload.hidden=false;}
            }finally{if(ticket===sequence)busy(false);}
        });
        button.addEventListener('click',open);
        $('reviewHomeworkSuggestion').addEventListener('click',()=>{$('homeworkSuggestionNotice').hidden=true;open();});
        $('dismissHomeworkSuggestion').addEventListener('click',()=>{$('homeworkSuggestionNotice').hidden=true;});
        $('dismissPreviousHomework').addEventListener('click',()=>{dismissed.add(board());$('previousHomeworkNotice').hidden=true;});
        reload.addEventListener('click',()=>{void load();});
        $('closeHomework').addEventListener('click',()=>dialog.close());
        dialog.addEventListener('close',()=>{sequence++;ready=false;});
        window.addEventListener('beforeunload',event=>{
            if(dialog.open&&teacher&&input.value!==baseline){event.preventDefault();event.returnValue='';}
        });
        return {sync,reset,loadPrevious,tick};
    }};
})();
