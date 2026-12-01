(function(){
    'use strict';
    const $=id=>document.getElementById(id);
    function bind(options){
        let catalog,doc,renderTask,loadingTask,version=0,page=1,crop=null,start=null,pdfjs,rendering=false;
        let cleanup=Promise.resolve();
        let taskVersion=0,previewUrls=[];
        let lessonVersion=0;
        const message=text=>{$('sheetMessage').textContent=text;};
        async function lessons(){
            const panel=$('lessonPanel');panel.hidden=!panel.hidden;
            $('showLessons').setAttribute('aria-expanded',String(!panel.hidden));
            if(panel.hidden)return;
            if($('materialSource').value!=='lesson'){await loadStudentTasks();return;}
            if(!catalog){
                $('loadLesson').disabled=true;
                try {catalog=(await options.request('/api/boards/lessons')).lessons;fillLessons();$('lessonMessage').textContent='';}
                catch(error){$('lessonMessage').textContent=error.message;}
                finally {if(!catalog)$('loadLesson').disabled=true;}
            }
        }
        function fillLessons(){
            $('lessonNumber').replaceChildren();
            (catalog||[]).filter(item=>item.course===$('lessonCourse').value).forEach(item=>{
                $('lessonNumber').add(new Option(`${item.number}. ${item.title}`,String(item.number)));
            });
            fillSections();
        }
        function fillSections(){
            const item=(catalog||[]).find(item=>item.course===$('lessonCourse').value&&item.number===Number($('lessonNumber').value));
            [...$('lessonSection').options].forEach(option=>{option.disabled=!item?.sections.includes(option.value);});
            $('lessonSection').value=[...$('lessonSection').options].find(option=>!option.disabled)?.value||'';
            void fillRange();
        }
        async function fillRange(){
            const version=++lessonVersion;
            $('loadLesson').disabled=true;$('lessonFrom').replaceChildren();$('lessonTo').replaceChildren();
            if(!$('lessonNumber').value||!$('lessonSection').value)return;
            try{
                const query=new URLSearchParams({course:$('lessonCourse').value,lesson:$('lessonNumber').value,section:$('lessonSection').value});
                const result=await options.request('/api/boards/lessons/tasks?'+query);
                if(version!==lessonVersion||$('materialSource').value!=='lesson')return;
                result.tasks.forEach(task=>{for(const key of ['lessonFrom','lessonTo'])$(key).add(new Option(task.label,task.file));});
                $('lessonTo').selectedIndex=result.tasks.length-1;
                $('loadLesson').disabled=!result.tasks.length;
            }catch(error){if(version===lessonVersion)$('lessonMessage').textContent=error.message;}
        }
        $('showLessons').addEventListener('click',lessons);
        $('closeLessons').addEventListener('click',()=>{$('lessonPanel').hidden=true;$('showLessons').setAttribute('aria-expanded','false');});
        $('lessonCourse').addEventListener('change',fillLessons);$('lessonNumber').addEventListener('change',fillSections);
        $('lessonSection').addEventListener('change',fillRange);
        $('lessonFrom').addEventListener('change',()=>{if($('lessonTo').selectedIndex<$('lessonFrom').selectedIndex)$('lessonTo').selectedIndex=$('lessonFrom').selectedIndex;});
        $('lessonTo').addEventListener('change',()=>{if($('lessonFrom').selectedIndex>$('lessonTo').selectedIndex)$('lessonFrom').selectedIndex=$('lessonTo').selectedIndex;});
        $('loadLesson').addEventListener('click',async()=>{
            $('loadLesson').disabled=true;$('lessonMessage').textContent='Wstawianie...';
            try {
                const source=$('materialSource').value,at=options.point();
                const result=source==='lesson'
                    ?await options.importLesson({course:$('lessonCourse').value,lesson:Number($('lessonNumber').value),section:$('lessonSection').value,from_file:$('lessonFrom').value,to_file:$('lessonTo').value,at})
                    :await options.importTasks({kind:source,task_ids:[...$('studentTaskList').querySelectorAll('input:checked')].map(input=>input.value),at});
                const count=result.changes?.filter(change=>change.object?.type==='header').length??result.count;
                $('lessonMessage').textContent=count?`Wstawiono: ${count}`:'Te zadania są już na tablicy.';
                if(count){options.resetPoint();pointChanged();}
            } catch(error){$('lessonMessage').textContent=error.message;}
            finally {$('loadLesson').disabled=false;}
        });
        function clearStudentTasks(){taskVersion++;previewUrls.forEach(url=>URL.revokeObjectURL(url));previewUrls=[];$('studentTaskList').replaceChildren();}
        async function loadStudentTasks(){
            clearStudentTasks();const version=taskVersion;
            $('loadLesson').disabled=true;$('lessonMessage').textContent=options.owner()?'Wczytywanie...':'Wybierz ucznia.';
            if(!options.owner())return;
            try{
                const data=await options.request(options.endpoint()+'/student-tasks?kind='+$('materialSource').value);
                if(version!==taskVersion)return;
                $('lessonMessage').textContent=data.tasks.length?'':'Brak zadań.';
                for(const task of data.tasks){
                    const row=document.createElement('div');row.className='student-task-item';
                    const label=document.createElement('label'),checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=task.id;
                    label.append(checkbox,document.createTextNode(task.title));
                    checkbox.addEventListener('change',()=>{$('loadLesson').disabled=!$('studentTaskList').querySelector('input:checked');});
                    const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Podgląd';detail.append(summary);
                    let loaded=false;
                    detail.addEventListener('toggle',async()=>{
                        if(!detail.open||loaded)return;loaded=true;
                        try{for(const path of task.images){
                            const blob=await window.apiFetchBlob(path);if(version!==taskVersion)return;
                            const url=URL.createObjectURL(blob),image=document.createElement('img');previewUrls.push(url);image.src=url;image.alt=task.title;detail.append(image);
                        }}catch(error){detail.append(document.createTextNode(error.message));}
                    });
                    row.append(label,detail);$('studentTaskList').append(row);
                }
            }catch(error){if(version===taskVersion)$('lessonMessage').textContent=error.message;}
        }
        $('materialSource').addEventListener('change',async()=>{
            lessonVersion++;
            const lesson=$('materialSource').value==='lesson';$('lessonFields').hidden=!lesson;$('studentTaskList').hidden=lesson;
            $('loadLesson').textContent=lesson?'Wstaw zadania':'Wstaw zaznaczone';
            if(lesson){clearStudentTasks();$('loadLesson').disabled=false;$('lessonMessage').textContent='';if(!catalog){$('lessonPanel').hidden=true;await lessons();}}
            else await loadStudentTasks();
        });
        const pointChanged=()=>{const point=options.point();$('materialPointLabel').textContent=point?`X: ${point.x}, Y: ${point.y}`:'Automatycznie';$('chooseMaterialPoint').setAttribute('aria-pressed','false');};
        $('chooseMaterialPoint').addEventListener('click',()=>{if(options.choosePoint())$('chooseMaterialPoint').setAttribute('aria-pressed','true');});
        $('resetMaterialPoint').addEventListener('click',()=>{options.resetPoint();pointChanged();});
        function clearCrop(){crop=start=null;$('sheetSelection').hidden=true;$('cutFormula').disabled=true;}
        async function engine(){
            if(!pdfjs){
                pdfjs=await import('./lib/pdfjs/pdf.mjs?v=6.5.438');
                pdfjs.GlobalWorkerOptions.workerSrc=new URL('static/lib/pdfjs/pdf.worker.mjs?v=6.5.438',document.baseURI).href;
            }
            return pdfjs;
        }
        async function openDocument(){
            clearTimeout(pageTimer);
            const current=++version,previous=loadingTask;
            clearCrop();renderTask?.cancel();loadingTask=null;doc=null;rendering=true;
            // PDF.js owns document cleanup on the loading task, including its worker.
            const released=cleanup.then(()=>previous?.destroy());
            cleanup=released.catch(()=>{});
            $('sheetCanvas').width=$('sheetCanvas').height=1;message('Wczytywanie...');
            try {
                await released;if(current!==version)return;
                const lib=await engine();
                if(current!==version)return;
                const sources=new Set(['wzory_matura.pdf','wzory_eo.pdf','wzory_spoza_tablic_mp.pdf','wzory_fizykochemiczne_EM2023.pdf']);
                if(!sources.has($('sheetSource').value))throw new Error('Nieprawidłowa karta.');
                const response=await fetch(new URL($('sheetSource').value,document.baseURI),{credentials:'same-origin'});
                if(!response.ok)throw new Error('Nie udało się wczytać karty wzorów.');
                const data=await response.arrayBuffer();
                if(current!==version)return;
                loadingTask=lib.getDocument({data:new Uint8Array(data),isEvalSupported:false,useWasm:false,disableFontFace:true,
                    standardFontDataUrl:new URL('static/lib/pdfjs/standard_fonts/',document.baseURI).href});
                const next=await loadingTask.promise;
                if(current!==version)return;
                doc=next;page=1;$('sheetPageCount').textContent=`/ ${doc.numPages}`;$('sheetPageNumber').max=doc.numPages;
                await renderPage();
            } catch(error){if(current===version){rendering=false;message('Nie udało się wczytać karty wzorów.');}}
        }
        async function renderPage(){
            if(!doc)return;
            const current=++version;renderTask?.cancel();clearCrop();message('Wczytywanie...');rendering=true;
            $('sheetPageNumber').value=page;$('sheetPrevious').disabled=page<=1;$('sheetNext').disabled=page>=doc.numPages;
            try {
                const entry=await doc.getPage(page);
                if(current!==version)return;
                const viewport=entry.getViewport({scale:2.5}),canvas=$('sheetCanvas');
                canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
                renderTask=entry.render({canvasContext:canvas.getContext('2d'),viewport});
                await renderTask.promise;
                if(current===version)message('');
            }catch(error){if(current===version&&error.name!=='RenderingCancelledException')message('Nie udało się wyświetlić strony.');}
            finally {if(current===version)rendering=false;}
        }
        $('showSheets').addEventListener('click',()=>{
            $('sheetDialog').showModal();
            if(!doc)openDocument();
        });
        $('sheetSource').addEventListener('change',openDocument);
        $('sheetPrevious').addEventListener('click',()=>{if(doc&&page>1){page--;renderPage();}});
        $('sheetNext').addEventListener('click',()=>{if(doc&&page<doc.numPages){page++;renderPage();}});
        let pageTimer;
        function changePage(){
            clearTimeout(pageTimer);if(!doc)return;
            const next=Math.min(doc.numPages,Math.max(1,Math.floor(Number($('sheetPageNumber').value)||1)));
            if(next===page){$('sheetPageNumber').value=page;return;}
            page=next;renderPage();
        }
        $('sheetPageNumber').addEventListener('change',changePage);
        $('sheetPageNumber').addEventListener('input',()=>{
            clearTimeout(pageTimer);pageTimer=setTimeout(changePage,250);
        });
        const position=event=>{const rect=$('sheetCanvas').getBoundingClientRect();return{x:event.clientX-rect.left,y:event.clientY-rect.top};};
        $('sheetPage').addEventListener('pointerdown',event=>{
            if(!doc||rendering||event.button>0)return;
            start=position(event);$('sheetPage').setPointerCapture(event.pointerId);event.preventDefault();clearSelection(start,start);
        });
        function clearSelection(a,b){
            const rect=$('sheetCanvas').getBoundingClientRect();
            crop=window.DSWhiteboardModel.cropPixels(a,b,rect,$('sheetCanvas'));
            const selection=$('sheetSelection');selection.hidden=false;
            selection.style.left=`${crop.x/$('sheetCanvas').width*100}%`;selection.style.top=`${crop.y/$('sheetCanvas').height*100}%`;
            selection.style.width=`${crop.width/$('sheetCanvas').width*100}%`;selection.style.height=`${crop.height/$('sheetCanvas').height*100}%`;
            $('cutFormula').disabled=crop.width<10||crop.height<10;
        }
        $('sheetPage').addEventListener('pointermove',event=>{if(start)clearSelection(start,position(event));});
        $('sheetPage').addEventListener('pointerup',event=>{if(start){clearSelection(start,position(event));start=null;}});
        $('sheetPage').addEventListener('pointercancel',clearCrop);
        $('cutFormula').addEventListener('click',async()=>{
            if(!crop||crop.width<10||crop.height<10)return;
            $('cutFormula').disabled=true;
            try {
                const canvas=document.createElement('canvas');canvas.width=crop.width;canvas.height=crop.height;
                canvas.getContext('2d').drawImage($('sheetCanvas'),crop.x,crop.y,crop.width,crop.height,0,0,crop.width,crop.height);
                const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
                if(!blob)throw new Error('Nie udało się wyciąć wzoru.');
                await options.insertImage(blob);$('sheetDialog').close();
            }catch(error){message(error.message);$('cutFormula').disabled=false;}
        });
        $('sheetDialog').addEventListener('close',()=>{start=null;});
        return {pointChanged,reset(){clearStudentTasks();pointChanged();$('lessonMessage').textContent='';if($('materialSource').value!=='lesson'&&!$('lessonPanel').hidden)void loadStudentTasks();}};
    }
    window.DSWhiteboardMaterials={bind};
})();
