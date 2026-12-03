(function(root){
    'use strict';
    let records=new Map(),student=null,sequence=0;
    const format=new Intl.DateTimeFormat('pl-PL',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Warsaw'});
    async function refresh(user){
        const current=++sequence;
        if(user?.role!=='student'){records.clear();student=null;return;}
        if(student!==user.id){records.clear();student=user.id;}
        const result=await root.apiFetch('/api/boards/exam-completions');
        if(current!==sequence)return;
        records=new Map((result.exams||[]).filter(row=>typeof row.source_id==='string'&&/^[A-Za-z0-9_-]{8,64}$/.test(row.board_id)&&/^\d{4}-\d{2}-\d{2}$/.test(row.completed_on)).map(row=>[row.source_id,row]));
    }
    function decorate(button,source){
        const record=records.get(source.id);if(!record||!button)return false;
        const date=format.format(new Date(record.completed_on+'T12:00:00Z')),note=document.createElement('small');
        note.className='exam-class-completion';note.textContent='Na zajęciach · '+date;
        button.classList.add('complete','completed-in-class');button.appendChild(note);
        button.title+=' · Wykonano na zajęciach '+date+' · Otwórz tablicę';button.setAttribute('aria-label',button.title);
        button.onclick=()=>location.assign('tablica.html?board='+encodeURIComponent(record.board_id));
        return true;
    }
    root.DSClassExamResults={refresh,decorate};
})(window);
