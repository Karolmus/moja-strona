(function(){
    'use strict';
    const day=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Warsaw'});
    const date=new Intl.DateTimeFormat('pl-PL',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Warsaw'});
    window.DSWhiteboardExams={bind(options){
        const $=id=>document.getElementById(id),dialog=$('boardExamDialog'),form=$('boardExamForm');
        let catalog=null,endpoint='',version=0,busy=false;
        const message=(text,error=false)=>{$('boardExamMessage').textContent=text;$('boardExamMessage').classList.toggle('panel-error',error);};
        function list(rows){
            $('boardExamList').replaceChildren();
            for(const row of rows){
                const item=document.createElement('li'),text=document.createElement('span'),remove=document.createElement('button'),icon=document.createElement('img');
                text.textContent=row.label+' · '+date.format(new Date(row.completed_on+'T12:00:00Z'));
                remove.type='button';remove.className='icon-button';remove.setAttribute('aria-label','Usuń oznaczenie: '+row.label);icon.src='static/icons/board/x.svg';icon.alt='';remove.appendChild(icon);
                remove.addEventListener('click',async()=>{
                    if(busy)return;busy=true;remove.disabled=true;const current=version,target=endpoint;
                    try{const result=await options.request(target,{method:'DELETE',body:JSON.stringify({source_id:row.source_id})});if(current===version)list(result.exams);}
                    catch(error){if(current===version)message(error.message,true);}
                    finally{busy=false;remove.disabled=false;}
                });
                item.append(text,remove);$('boardExamList').appendChild(item);
            }
        }
        function sources(){
            const select=$('boardExamSource');select.replaceChildren();
            for(const row of catalog||[])if(row.level===$('boardExamLevel').value){
                const item=document.createElement('option');item.value=row.id;item.textContent=row.detail;select.appendChild(item);
            }
            $('saveBoardExam').disabled=!select.options.length||busy;
        }
        $('markBoardExam').addEventListener('click',async()=>{
            if(!options.ready()||busy||dialog.open)return;
            const current=++version;endpoint=options.endpoint()+'/exams';message('');dialog.showModal();$('saveBoardExam').disabled=true;
            $('boardExamDate').max=day.format(new Date());$('boardExamDate').value=day.format(new Date(options.createdAt()||Date.now()));
            try{
                const [available,completed]=await Promise.all([catalog?{exams:catalog}:options.request('/api/boards/exam-catalog'),options.request(endpoint)]);
                if(current!==version||!dialog.open)return;
                catalog=available.exams;$('boardExamLevel').value=options.level()||'matura_podstawowa';sources();list(completed.exams);
            }catch(error){if(current===version)message(error.message,true);}
        });
        $('boardExamLevel').addEventListener('change',sources);
        form.addEventListener('submit',async event=>{
            event.preventDefault();if(busy)return;
            const current=version,target=endpoint;busy=true;$('saveBoardExam').disabled=true;message('');
            try{
                const result=await options.request(target,{method:'POST',body:JSON.stringify({source_id:$('boardExamSource').value,completed_on:$('boardExamDate').value})});
                if(current===version){list(result.exams);message('Zapisano wykonanie arkusza.');}
            }catch(error){if(current===version)message(error.message,true);}
            finally{busy=false;$('saveBoardExam').disabled=false;}
        });
        dialog.addEventListener('close',()=>{version++;$('boardExamList').replaceChildren();});
    }};
})();
