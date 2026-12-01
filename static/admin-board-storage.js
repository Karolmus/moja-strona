(function(){
    'use strict';
    const number=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2});
    const date=new Intl.DateTimeFormat('pl-PL',{weekday:'long',day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Warsaw'});
    function formatBytes(bytes){
        if(!Number.isFinite(bytes)||bytes<0)return '-';
        const units=['B','kB','MB','GB','TB'];let unit=0;
        while(bytes>=1000&&unit<units.length-1){bytes/=1000;unit++;}
        return `${number.format(bytes)} ${units[unit]}`;
    }
    window.DSBoardStorage={formatBytes,create(){
        const $=id=>document.getElementById(id),rows=$('boardStorageRows'),status=$('boardStorageStatus');
        const prev=$('boardStoragePrev'),next=$('boardStorageNext'),refresh=$('refreshBoardStorage');
        let page=1,pageCount=1,loading=false,summaryLoading=false,summaryVersion=0;
        function renderSummary(overview){
            const summary=$('boardStorageSummary');
            if(summary){
                summary.hidden=false;
                $('boardStorageSummaryActive').textContent=formatBytes(overview.total_bytes);
                $('boardStorageSummaryRetained').textContent=formatBytes(overview.retained_image_bytes||0);
                $('boardStorageSummaryStored').textContent=formatBytes(overview.stored_total_bytes??overview.total_bytes);
                summary.title='Aktualna zawartość tablic oraz zdjęcia zachowane do cofania zmian. Bez narzutu bazy danych.';
            }
            summaryVersion++;
        }
        async function loadSummary(){
            if(summaryLoading||document.hidden)return;
            summaryLoading=true;const version=summaryVersion;
            try{const data=await window.apiFetch('/api/admin/boards/storage?summary=1');if(version===summaryVersion)renderSummary(data.overview);}
            catch(_error){if($('boardStorageSummary')){$('boardStorageSummary').hidden=false;$('boardStorageSummary').title='Nie udało się odświeżyć rozmiaru tablic. Kliknij, aby ponowić.';}}
            finally{summaryLoading=false;}
        }
        function controls(){prev.disabled=loading||page<=1;next.disabled=loading||page>=pageCount;refresh.disabled=loading;}
        function render(data){
            page=data.page;pageCount=data.page_count;
            renderSummary(data.overview);
            $('boardStorageCount').textContent=number.format(data.overview.board_count);
            for(const [id,key] of [['boardStorageDrawings','drawing_bytes'],['boardStorageImages','image_bytes'],['boardStorageTotal','total_bytes']]){
                $(id).textContent=formatBytes(data.overview[key]);
            }
            const retained=$('boardStorageRetained');
            if(retained)retained.textContent=`Zdjęcia zachowane do cofania: ${formatBytes(data.overview.retained_image_bytes||0)}. Łącznie w bazie: ${formatBytes(data.overview.stored_total_bytes??data.overview.total_bytes)}.`;
            rows.replaceChildren();
            for(const board of data.boards){
                const row=document.createElement('tr'),student=document.createElement('td'),topic=document.createElement('td');
                const title=document.createElement('a'),created=document.createElement('time');
                title.className='board-storage-open';title.href='tablica.html?board='+encodeURIComponent(board.id);
                student.textContent=board.student_name||'Bez przypisanego ucznia';title.textContent=board.title;
                created.dateTime=board.created_at;created.textContent=date.format(new Date(board.created_at));
                const meta=document.createElement('div'),size=document.createElement('span'),remove=document.createElement('button'),icon=document.createElement('img');
                meta.className='board-storage-meta';size.textContent=formatBytes(board.total_bytes);
                remove.type='button';remove.className='btn secondary board-storage-delete';remove.setAttribute('aria-label',`Usuń tablicę: ${board.title}`);remove.title='Usuń tablicę';
                icon.src='static/icons/board/trash-2.svg';icon.alt='';remove.appendChild(icon);
                remove.addEventListener('click',async()=>{
                    if(loading||!window.confirm(`Usunąć tablicę „${board.title}” (${created.textContent})? Tej operacji nie można cofnąć.`))return;
                    remove.disabled=true;loading=true;controls();status.textContent='';
                    try{await window.apiFetch(`/api/admin/boards/${encodeURIComponent(board.id)}`,{method:'DELETE'});loading=false;await load();}
                    catch(error){status.textContent=error.message||'Nie udało się usunąć tablicy.';}
                    finally{loading=false;remove.disabled=false;controls();}
                });
                meta.append(created,size,remove);topic.append(title,meta);row.append(student,topic);
                for(const [label,key] of [['Zapis','drawing_bytes'],['Zdjęcia','image_bytes'],['Razem','total_bytes']]){
                    const cell=document.createElement('td');cell.dataset.label=label;cell.textContent=formatBytes(board[key]);
                    if(key==='total_bytes'&&board.retained_image_bytes){const history=document.createElement('small');history.className='board-storage-retained';history.textContent=`Cofanie: ${formatBytes(board.retained_image_bytes)}`;cell.appendChild(history);}
                    row.appendChild(cell);
                }
                rows.appendChild(row);
            }
            if(!data.boards.length){
                const row=document.createElement('tr'),cell=document.createElement('td');
                row.className='board-storage-empty';cell.colSpan=5;cell.textContent='Brak tablic.';row.appendChild(cell);rows.appendChild(row);
            }
            $('boardStoragePage').textContent=`${page} / ${pageCount}`;
        }
        async function load(requested=page){
            if(loading)return;
            loading=true;controls();status.textContent='Wczytywanie...';rows.setAttribute('aria-busy','true');
            try{render(await window.apiFetch(`/api/admin/boards/storage?page=${requested}`));status.textContent='';}
            catch(error){status.textContent=error.message||'Nie udało się wczytać zajętości tablic.';}
            finally{loading=false;rows.setAttribute('aria-busy','false');controls();}
        }
        refresh.addEventListener('click',()=>load());prev.addEventListener('click',()=>load(page-1));next.addEventListener('click',()=>load(page+1));
        $('boardStorageSummary')?.addEventListener('click',()=>document.querySelector('[data-admin-tab="boards"]').click());
        document.addEventListener('visibilitychange',()=>{if(!document.hidden)void loadSummary();});
        window.addEventListener('focus',()=>void loadSummary());
        return {load,loadSummary};
    }};
})();
