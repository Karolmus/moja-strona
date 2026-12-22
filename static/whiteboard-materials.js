(function(){
    'use strict';
    const $=id=>document.getElementById(id);
    function sourceCrop(source,crop,title,page){
        const canvas=document.createElement('canvas'),width=Math.max(240,crop.width),scale=Math.max(1,width/800),padding=8*scale,lineHeight=20*scale;
        const context=canvas.getContext('2d');context.font=`${14*scale}px Arial`;
        const lines=[];let line='';
        for(const word of `${title} \u00b7 str. ${page}`.split(/\s+/)){
            const next=line?line+' '+word:word;
            if(line&&context.measureText(next).width>width-2*padding){lines.push(line);line=word;}else line=next;
        }
        if(line)lines.push(line);
        const header=Math.ceil(lines.length*lineHeight+2*padding);
        canvas.width=width;canvas.height=header+crop.height;
        context.fillStyle='white';context.fillRect(0,0,width,canvas.height);context.fillStyle='#526175';context.font=`${14*scale}px Arial`;context.textBaseline='top';
        lines.forEach((text,i)=>context.fillText(text,padding,padding+i*lineHeight));
        context.strokeStyle='#d6dee7';context.lineWidth=scale;context.beginPath();context.moveTo(0,header-scale/2);context.lineTo(width,header-scale/2);context.stroke();
        context.drawImage(source,crop.x,crop.y,crop.width,crop.height,(width-crop.width)/2,header,crop.width,crop.height);
        return canvas;
    }
    function bind(options){
        let catalog,catalogRequest,doc,loadingTask,version=0,page=1,crop=null,start=null,pdfjs;
        let sheetObserver=null,sheetQueue=[],sheetWorker=0,scrollFrame=0;
        const sheetPages=new Map(),sheetTasks=new Set();
        const pageText=new Map(),search=window.DSWhiteboardSheetSearch;
        let searchTimer,searchVersion=0,searchMatches=[],searchIndex=-1;
        let cleanup=Promise.resolve();
        let taskVersion=0,previewUrls=[];
        let lessonVersion=0,lastTaskVersion=0,selectionEdit=0;
        let examCatalog=null,examCatalogRequest,examVersion=0,sourceReady=false,importBusy=false;
        let sheetSource='wzory_matura.pdf';
        const message=text=>{$('sheetMessage').textContent=text;};
        function setReady(ready){sourceReady=ready;$('loadLesson').disabled=importBusy||!ready;}
        function setOpen(open){
            $('lessonPanel').hidden=!open;
            const exam=$('materialSource').value==='exam';
            $('showLessons').setAttribute('aria-expanded',String(open&&!exam));
            $('showExams').setAttribute('aria-expanded',String(open&&exam));
        }
        async function materials(source){
            const open=$('lessonPanel').hidden||$('materialSource').value!==source;
            $('materialSource').value=source;setOpen(open);
            if(!open)return;
            await prepareSource();
        }
        async function prepareSource(){
            const source=$('materialSource').value;
            setOpen(!$('lessonPanel').hidden);
            lessonVersion++;examVersion++;clearStudentTasks();setReady(false);$('lessonMessage').textContent='';
            $('lessonFields').hidden=source!=='lesson';$('examFields').hidden=source!=='exam';
            $('studentTaskList').hidden=source==='lesson'||source==='exam';
            $('loadLesson').textContent=source==='lesson'||source==='exam'?'Wstaw zadania':'Wstaw zaznaczone';
            clearLastTask();
            if(source==='lesson')void loadLastTask(true);
            if(source==='exam'){await loadExams();return;}
            if(source!=='lesson'){await loadStudentTasks();return;}
            if(catalog){await fillRange();return;}
            const version=lessonVersion;
            try{
                if(!catalogRequest)catalogRequest=options.request('/api/boards/lessons').then(data=>data.lessons).finally(()=>{catalogRequest=null;});
                catalog=await catalogRequest;
                if(version===lessonVersion&&$('materialSource').value==='lesson')fillLessons();
            }catch(error){if(version===lessonVersion)$('lessonMessage').textContent=error.message;}
        }
        function fillLessons(preferred){
            $('lessonNumber').replaceChildren();
            (catalog||[]).filter(item=>item.course===$('lessonCourse').value).forEach(item=>{
                $('lessonNumber').add(new Option(`${item.number}. ${item.title}`,String(item.number)));
            });
            if(preferred)$('lessonNumber').value=String(preferred.lesson);
            return fillSections(preferred);
        }
        function fillSections(preferred){
            const item=(catalog||[]).find(item=>item.course===$('lessonCourse').value&&item.number===Number($('lessonNumber').value));
            [...$('lessonSection').options].forEach(option=>{option.disabled=!item?.sections.includes(option.value);});
            $('lessonSection').value=[...$('lessonSection').options].find(option=>!option.disabled)?.value||'';
            if(preferred&&item?.sections.includes(preferred.section))$('lessonSection').value=preferred.section;
            return fillRange(preferred?.file);
        }
        async function fillRange(preferredFile){
            const version=++lessonVersion;
            setReady(false);$('lessonMessage').textContent='';$('lessonFrom').replaceChildren();$('lessonTo').replaceChildren();
            if(!$('lessonNumber').value||!$('lessonSection').value)return;
            try{
                const query=new URLSearchParams({course:$('lessonCourse').value,lesson:$('lessonNumber').value,section:$('lessonSection').value});
                const result=await options.request('/api/boards/lessons/tasks?'+query);
                if(version!==lessonVersion||$('materialSource').value!=='lesson')return;
                result.tasks.forEach(task=>{for(const key of ['lessonFrom','lessonTo'])$(key).add(new Option(task.label,task.file));});
                $('lessonTo').selectedIndex=result.tasks.length-1;
                if(typeof preferredFile==='string'&&result.tasks.some(task=>task.file===preferredFile))$('lessonFrom').value=preferredFile;
                setReady(Boolean(result.tasks.length));
            }catch(error){if(version===lessonVersion)$('lessonMessage').textContent=error.message;}
        }
        function clearLastTask(){
            lastTaskVersion++;$('lastLessonTask').hidden=true;$('lastLessonTaskLabel').textContent='Ostatnio wklejono';$('lastLessonTaskTitle').textContent='';$('lastLessonTaskBoard').textContent='';$('lessonSuggestion').textContent='';
        }
        async function loadLastTask(autoCourse=false){
            clearLastTask();const version=lastTaskVersion,edit=selectionEdit,board=options.board?.(),owner=options.owner(),course=$('lessonCourse').value;
            if(!board||!owner)return;
            try{
                const result=await options.request(options.endpoint()+'/last-lesson-task?'+new URLSearchParams({course:autoCourse?'auto':course}));
                if(version!==lastTaskVersion||options.board()!==board||options.owner()!==owner||$('materialSource').value!=='lesson'||$('lessonCourse').value!==course)return;
                const task=result.task;if(!task)return;
                if(autoCourse&&edit!==selectionEdit)return;
                const chosenCourse=autoCourse&&['mp','eo'].includes(task.course)?task.course:course;
                const courseChanged=chosenCourse!==course;if(courseChanged)$('lessonCourse').value=chosenCourse;
                const written=task.suggestion?.worked_title;
                $('lastLessonTaskLabel').textContent=written?'Ostatnie zapiski':'Ostatnio wklejono';
                $('lastLessonTaskTitle').textContent=`${chosenCourse.toUpperCase()} · ${written||task.title}`;
                const date=new Date(task.created_at),when=Number.isFinite(date.getTime())?date.toLocaleDateString('pl-PL',{timeZone:'Europe/Warsaw'}):'';
                $('lastLessonTaskBoard').textContent=[task.board_title,when].filter(Boolean).join(' · ');
                $('lastLessonTask').hidden=false;
                if(task.suggestion?.file||courseChanged){
                    const proposal=task.suggestion?.file?task.suggestion:task;
                    if(task.suggestion?.file)$('lessonSuggestion').textContent=`Propozycja: lekcja ${proposal.lesson}, od zadania ${proposal.label}`;
                    if(!catalog)await catalogRequest;
                    if(version===lastTaskVersion&&edit===selectionEdit&&options.board()===board&&options.owner()===owner&&$('materialSource').value==='lesson'&&$('lessonCourse').value===chosenCourse&&catalog?.some(item=>item.course===chosenCourse&&item.number===proposal.lesson))await fillLessons(proposal);
                }
            }catch(_error){/* The optional hint must not block task selection. */}
        }
        async function loadExams(){
            const version=++examVersion;setReady(false);$('examSource').disabled=true;
            try{
                if(!examCatalog){
                    if(!examCatalogRequest)examCatalogRequest=options.request('/api/boards/exam-catalog').then(data=>data.exams).finally(()=>{examCatalogRequest=null;});
                    examCatalog=await examCatalogRequest;
                }
                if(version!==examVersion||$('materialSource').value!=='exam')return;
                fillExams();
            }catch(error){if(version===examVersion)$('lessonMessage').textContent=error.message;}
        }
        function fillExams(){
            const previous=$('examSource').value;$('examSource').replaceChildren();
            for(const item of examCatalog||[])if(item.level===$('examLevel').value)$('examSource').add(new Option(item.detail,item.id));
            if([...$('examSource').options].some(option=>option.value===previous))$('examSource').value=previous;
            $('examSource').disabled=!$('examSource').options.length;void fillExamRange();
        }
        async function fillExamRange(){
            const version=++examVersion;setReady(false);$('lessonMessage').textContent='';$('examFrom').replaceChildren();$('examTo').replaceChildren();
            if(!$('examSource').value)return;
            try{
                const result=await options.request('/api/boards/exam-tasks?'+new URLSearchParams({source_id:$('examSource').value}));
                if(version!==examVersion||$('materialSource').value!=='exam')return;
                result.tasks.forEach(task=>{for(const key of ['examFrom','examTo'])$(key).add(new Option(task.label,task.file));});
                $('examTo').selectedIndex=result.tasks.length-1;setReady(Boolean(result.tasks.length));
            }catch(error){if(version===examVersion)$('lessonMessage').textContent=error.message;}
        }
        $('showLessons').addEventListener('click',()=>materials('lesson'));
        $('showExams').addEventListener('click',()=>materials('exam'));
        $('closeLessons').addEventListener('click',()=>setOpen(false));
        for(const id of ['lessonCourse','lessonNumber','lessonSection','lessonFrom','lessonTo'])$(id).addEventListener('change',()=>{selectionEdit++;});
        $('lessonCourse').addEventListener('change',()=>{if(catalog){fillLessons();void loadLastTask();}else void prepareSource();});$('lessonNumber').addEventListener('change',()=>fillSections());
        $('lessonSection').addEventListener('change',()=>fillRange());
        $('examLevel').addEventListener('change',loadExams);$('examSource').addEventListener('change',fillExamRange);
        for(const prefix of ['lesson','exam']){
            $(prefix+'From').addEventListener('change',()=>{if($(prefix+'To').selectedIndex<$(prefix+'From').selectedIndex)$(prefix+'To').selectedIndex=$(prefix+'From').selectedIndex;});
            $(prefix+'To').addEventListener('change',()=>{if($(prefix+'From').selectedIndex>$(prefix+'To').selectedIndex)$(prefix+'From').selectedIndex=$(prefix+'To').selectedIndex;});
        }
        $('loadLesson').addEventListener('click',async()=>{
            if(importBusy||!sourceReady)return;
            importBusy=true;setReady(sourceReady);$('lessonMessage').textContent='Wstawianie...';
            const source=$('materialSource').value;
            try {
                const at=options.point();
                const result=source==='lesson'
                    ?await options.importLesson({course:$('lessonCourse').value,lesson:Number($('lessonNumber').value),section:$('lessonSection').value,from_file:$('lessonFrom').value,to_file:$('lessonTo').value,at})
                    :source==='exam'?await options.importExam({source_id:$('examSource').value,from_file:$('examFrom').value,to_file:$('examTo').value,at})
                    :await options.importTasks({kind:source,task_ids:[...$('studentTaskList').querySelectorAll('input:checked')].map(input=>input.value),at});
                const count=result.changes?.filter(change=>change.object?.type==='header').length??result.count;
                if(source===$('materialSource').value)$('lessonMessage').textContent=count?`Wstawiono: ${count}`:'Te zadania są już na tablicy.';
                if(source==='lesson'&&source===$('materialSource').value)void loadLastTask();
                if(count){options.resetPoint();pointChanged();}
            } catch(error){if(source===$('materialSource').value)$('lessonMessage').textContent=error.message;}
            finally {importBusy=false;setReady(sourceReady);}
        });
        function clearStudentTasks(){taskVersion++;previewUrls.forEach(url=>URL.revokeObjectURL(url));previewUrls=[];$('studentTaskList').replaceChildren();}
        async function loadStudentTasks(){
            clearStudentTasks();const version=taskVersion;
            setReady(false);$('lessonMessage').textContent=options.owner()?'Wczytywanie...':'Wybierz ucznia.';
            if(!options.owner())return;
            try{
                const data=await options.request(options.endpoint()+'/student-tasks?kind='+$('materialSource').value);
                if(version!==taskVersion)return;
                $('lessonMessage').textContent=data.tasks.length?'':'Brak zadań.';
                for(const task of data.tasks){
                    const row=document.createElement('div');row.className='student-task-item';
                    const label=document.createElement('label'),checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=task.id;
                    label.append(checkbox,document.createTextNode(task.title));
                    checkbox.addEventListener('change',()=>{setReady(Boolean($('studentTaskList').querySelector('input:checked')));});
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
        $('materialSource').addEventListener('change',prepareSource);
        const pointChanged=()=>{const point=options.point();$('materialPointLabel').textContent=point?`X: ${point.x}, Y: ${point.y}`:'Automatycznie';$('chooseMaterialPoint').setAttribute('aria-pressed','false');};
        $('chooseMaterialPoint').addEventListener('click',()=>{if(options.choosePoint())$('chooseMaterialPoint').setAttribute('aria-pressed','true');});
        $('resetMaterialPoint').addEventListener('click',()=>{options.resetPoint();pointChanged();});
        function clearCrop(){crop=start=null;sheetPages.forEach(entry=>{entry.selection.hidden=true;});$('cutFormula').disabled=true;}
        function paintSearch(){
            sheetPages.forEach(entry=>entry.root.querySelectorAll('.sheet-search-highlight').forEach(mark=>mark.remove()));
            const match=searchMatches[searchIndex],entry=match&&sheetPages.get(match.page);if(!entry)return;
            for(const rect of match.rects){
                const mark=document.createElement('div');mark.className='sheet-search-highlight';mark.setAttribute('aria-hidden','true');
                Object.assign(mark.style,{left:`${rect.x*100}%`,top:`${rect.y*100}%`,width:`${rect.width*100}%`,height:`${rect.height*100}%`});entry.root.append(mark);
            }
        }
        function resetSearch(){
            resetSearchResults();pageText.clear();
        }
        function showSearch(index){
            if(!searchMatches.length)return;
            searchIndex=(index+searchMatches.length)%searchMatches.length;
            const match=searchMatches[searchIndex],entry=sheetPages.get(match.page);if(!entry)return;
            clearCrop();paintSearch();page=match.page;$('sheetPageNumber').value=page;
            const y=Math.min(...match.rects.map(rect=>rect.y));
            $('sheetViewport').scrollTop=entry.root.offsetTop+Math.max(0,y*entry.root.clientHeight-32);
            entry.visible=true;queuePage(entry);$('sheetSearchResult').textContent=`${searchIndex+1} / ${searchMatches.length}`;
        }
        async function runSearch(){
            clearTimeout(searchTimer);const current=++searchVersion,document=doc,documentVersion=version,query=search.normalize($('sheetSearch').value);
            searchMatches=[];searchIndex=-1;paintSearch();$('sheetSearchPrevious').disabled=$('sheetSearchNext').disabled=true;
            $('sheetSearchClear').disabled=!$('sheetSearch').value;$('sheetSearchResult').textContent=query&&document?'Szukanie...':'';
            if(!query||!document)return;
            try{
                const matches=[];
                for(let number=1;number<=document.numPages;number++){
                    if(current!==searchVersion||documentVersion!==version)return;
                    if(!pageText.has(number))pageText.set(number,(async()=>{
                        const pdfPage=await document.getPage(number);
                        try{return search.index(await pdfPage.getTextContent(),pdfPage.getViewport({scale:1}));}
                        finally{pdfPage.cleanup();}
                    })());
                    const indexed=await pageText.get(number);
                    if(current!==searchVersion||documentVersion!==version)return;
                    for(const match of search.find(indexed,query))matches.push({...match,page:number});
                }
                searchMatches=matches;$('sheetSearchPrevious').disabled=$('sheetSearchNext').disabled=!matches.length;
                if(matches.length)showSearch(0);else $('sheetSearchResult').textContent='Brak wyników';
            }catch(error){if(current===searchVersion&&documentVersion===version){pageText.clear();$('sheetSearchResult').textContent='Błąd wyszukiwania';}}
        }
        $('sheetSearch').addEventListener('input',()=>{resetSearchResults();searchTimer=setTimeout(runSearch,250);});
        function resetSearchResults(){
            clearTimeout(searchTimer);searchVersion++;searchMatches=[];searchIndex=-1;paintSearch();
            $('sheetSearchResult').textContent='';$('sheetSearchPrevious').disabled=$('sheetSearchNext').disabled=true;$('sheetSearchClear').disabled=!$('sheetSearch').value;
        }
        $('sheetSearch').addEventListener('keydown',event=>{
            if(event.key==='Enter'){event.preventDefault();if(searchMatches.length)showSearch(searchIndex+(event.shiftKey?-1:1));else void runSearch();}
            if(event.key==='Escape'){event.preventDefault();event.stopPropagation();$('sheetSearch').value='';resetSearchResults();}
        });
        $('sheetSearchPrevious').addEventListener('click',()=>showSearch(searchIndex-1));
        $('sheetSearchNext').addEventListener('click',()=>showSearch(searchIndex+1));
        $('sheetSearchClear').addEventListener('click',()=>{$('sheetSearch').value='';resetSearchResults();$('sheetSearch').focus();});
        function stopSheets(){
            sheetObserver?.disconnect();sheetObserver=null;sheetQueue=[];sheetWorker=0;
            sheetTasks.forEach(task=>task.cancel());sheetTasks.clear();
            if(scrollFrame)cancelAnimationFrame(scrollFrame);scrollFrame=0;
        }
        function clearPages(){
            sheetPages.forEach(entry=>{entry.canvas.width=entry.canvas.height=1;});sheetPages.clear();
            $('sheetPages').replaceChildren();
        }
        function trimPages(){
            const ready=[...sheetPages.values()].filter(entry=>entry.root.dataset.ready==='true'),viewport=$('sheetViewport').getBoundingClientRect();let count=ready.length;
            ready.filter(entry=>{
                const rect=entry.root.getBoundingClientRect();return crop?.entry!==entry&&(rect.bottom<=viewport.top||rect.top>=viewport.bottom);
            }).sort((a,b)=>Math.abs(b.number-page)-Math.abs(a.number-page)).forEach(entry=>{
                if(count<=5)return;
                entry.canvas.width=entry.canvas.height=1;entry.root.dataset.ready='false';count--;
            });
        }
        function updatePageNumber(){
            scrollFrame=0;
            const viewport=$('sheetViewport').getBoundingClientRect();let best=0;
            for(const entry of sheetPages.values()){
                const rect=entry.root.getBoundingClientRect(),visible=Math.max(0,Math.min(rect.bottom,viewport.bottom)-Math.max(rect.top,viewport.top));
                if(visible>best){best=visible;page=entry.number;}
                if(visible>0){entry.visible=true;queuePage(entry);}
            }
            if(document.activeElement!==$('sheetPageNumber'))$('sheetPageNumber').value=page;
            trimPages();
        }
        function queuePage(entry){
            if(entry.root.dataset.ready==='true'||entry.rendering||sheetQueue.includes(entry))return;
            sheetQueue.push(entry);void renderPages();
        }
        async function renderPages(){
            const current=version,document=doc;if(!document||sheetWorker===current)return;sheetWorker=current;
            try{
                while(current===version&&sheetQueue.length){
                    const entry=sheetQueue.shift();if(!entry.visible||entry.root.dataset.ready==='true')continue;
                    let pdfPage,task;entry.rendering=true;
                    try{
                        pdfPage=await document.getPage(entry.number);if(current!==version)return;
                        const base=pdfPage.getViewport({scale:1}),scale=Math.min(2.5,4096/Math.max(base.width,base.height),Math.sqrt(12000000/(base.width*base.height)));
                        const viewport=pdfPage.getViewport({scale}),canvas=entry.canvas;
                        canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
                        task=pdfPage.render({canvasContext:canvas.getContext('2d'),viewport,background:'white'});sheetTasks.add(task);await task.promise;
                        if(current===version){entry.root.dataset.ready='true';entry.root.dataset.error='false';message('');trimPages();}
                    }catch(error){if(current===version&&error.name!=='RenderingCancelledException'){entry.root.dataset.error='true';message('Nie udało się wyświetlić strony.');}}
                    finally{entry.rendering=false;if(task)sheetTasks.delete(task);pdfPage?.cleanup();}
                }
            }finally{if(sheetWorker===current)sheetWorker=0;}
        }
        async function buildPages(current){
            const document=doc;
            sheetObserver=new IntersectionObserver(entries=>{
                if(current!==version)return;
                for(const observed of entries){
                    const entry=sheetPages.get(Number(observed.target.dataset.page));if(!entry)continue;
                    entry.visible=observed.isIntersecting;if(entry.visible)queuePage(entry);
                }
                trimPages();
            },{root:$('sheetViewport'),rootMargin:'500px 0px'});
            for(let number=1;number<=document.numPages;number++){
                const pdfPage=await document.getPage(number);if(current!==version)return;
                const viewport=pdfPage.getViewport({scale:1});pdfPage.cleanup();
                const root=window.document.createElement('div'),canvas=window.document.createElement('canvas'),selection=window.document.createElement('div');
                root.className='sheet-page';root.dataset.page=number;root.dataset.ready='false';root.style.aspectRatio=`${viewport.width} / ${viewport.height}`;
                canvas.width=canvas.height=1;canvas.setAttribute('aria-label',`Strona ${number} karty wzorów`);selection.className='sheet-selection';selection.hidden=true;
                if(number===1){root.id='sheetPage';canvas.id='sheetCanvas';selection.id='sheetSelection';}
                root.append(canvas,selection);$('sheetPages').append(root);
                const entry={number,root,canvas,selection,visible:false,rendering:false};sheetPages.set(number,entry);sheetObserver.observe(root);
            }
        }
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
            resetSearch();clearCrop();stopSheets();clearPages();loadingTask=null;doc=null;
            // PDF.js owns document cleanup on the loading task, including its worker.
            const released=cleanup.then(()=>previous?.destroy());
            cleanup=released.catch(()=>{});
            $('sheetViewport').scrollTop=0;$('sheetPageNumber').disabled=true;message('Wczytywanie...');
            try {
                await released;if(current!==version)return;
                const lib=await engine();
                if(current!==version)return;
                const sources=new Set(['wzory_matura.pdf','wzory_eo.pdf','wzory_spoza_tablic_mp.pdf','wzory_fizykochemiczne_EM2023.pdf']);
                if(!sources.has(sheetSource))throw new Error('Nieprawidłowa karta.');
                const response=await fetch(new URL(sheetSource,document.baseURI),{credentials:'same-origin'});
                if(!response.ok)throw new Error('Nie udało się wczytać karty wzorów.');
                const data=await response.arrayBuffer();
                if(current!==version)return;
                loadingTask=lib.getDocument({data:new Uint8Array(data),isEvalSupported:false,useWasm:false,disableFontFace:true,
                    standardFontDataUrl:new URL('static/lib/pdfjs/standard_fonts/',document.baseURI).href});
                const next=await loadingTask.promise;
                if(current!==version)return;
                doc=next;page=1;$('sheetPageCount').textContent=`/ ${doc.numPages}`;$('sheetPageNumber').max=doc.numPages;
                $('sheetPageNumber').value=page;await buildPages(current);
                if(current===version){$('sheetPageNumber').disabled=false;void runSearch();}
            } catch(error){if(current===version)message('Nie udało się wczytać karty wzorów.');}
        }
        $('showSheets').addEventListener('click',()=>{
            $('sheetDialog').showModal();
            $('sheetSource').querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
            if(!doc)openDocument();
        });
        $('sheetSource').addEventListener('click',event=>{
            const tab=event.target.closest('[data-sheet-source]');if(!tab||tab.dataset.sheetSource===sheetSource)return;
            sheetSource=tab.dataset.sheetSource;
            $('sheetSource').querySelectorAll('[data-sheet-source]').forEach(item=>{
                const active=item===tab;item.setAttribute('aria-selected',String(active));item.tabIndex=active?0:-1;
            });
            tab.scrollIntoView({block:'nearest',inline:'nearest'});
            void openDocument();
        });
        $('sheetSource').addEventListener('keydown',event=>{
            if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
            const tabs=[...$('sheetSource').querySelectorAll('[data-sheet-source]')],index=tabs.indexOf(document.activeElement);
            if(index<0)return;
            event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
            tabs[next].focus();tabs[next].click();
        });
        $('sheetViewport').addEventListener('scroll',()=>{if(!scrollFrame)scrollFrame=requestAnimationFrame(updatePageNumber);},{passive:true});
        $('sheetCrop').addEventListener('click',()=>{
            const active=$('sheetCrop').getAttribute('aria-pressed')!=='true';$('sheetCrop').setAttribute('aria-pressed',String(active));
            $('sheetPages').dataset.cropping=String(active);if(!active)clearCrop();
        });
        let pageTimer;
        function changePage(){
            clearTimeout(pageTimer);if(!doc)return;
            const next=Math.min(doc.numPages,Math.max(1,Math.floor(Number($('sheetPageNumber').value)||1)));
            if(next===page){$('sheetPageNumber').value=page;return;}
            page=next;
            const entry=sheetPages.get(page);if(!entry)return;
            $('sheetViewport').scrollTop=entry.root.offsetTop;
            entry.visible=true;queuePage(entry);
        }
        $('sheetPageNumber').addEventListener('change',changePage);
        $('sheetPageNumber').addEventListener('blur',updatePageNumber);
        $('sheetPageNumber').addEventListener('input',()=>{
            clearTimeout(pageTimer);pageTimer=setTimeout(changePage,250);
        });
        const position=(event,entry)=>{const rect=entry.canvas.getBoundingClientRect();return{x:event.clientX-rect.left,y:event.clientY-rect.top};};
        $('sheetPages').addEventListener('pointerdown',event=>{
            const entry=sheetPages.get(Number(event.target.closest('.sheet-page')?.dataset.page));
            if(!doc||!entry||entry.root.dataset.ready!=='true'||event.button>0||$('sheetCrop').getAttribute('aria-pressed')!=='true')return;
            clearCrop();start={...position(event,entry),entry,pointerId:event.pointerId};
            entry.root.setPointerCapture(event.pointerId);event.preventDefault();clearSelection(start,position(event,entry));
        });
        function clearSelection(a,b){
            const entry=a.entry,rect=entry.canvas.getBoundingClientRect();
            crop={...window.DSWhiteboardModel.cropPixels(a,b,rect,entry.canvas),entry};
            const selection=entry.selection;selection.hidden=false;
            selection.style.left=`${crop.x/entry.canvas.width*100}%`;selection.style.top=`${crop.y/entry.canvas.height*100}%`;
            selection.style.width=`${crop.width/entry.canvas.width*100}%`;selection.style.height=`${crop.height/entry.canvas.height*100}%`;
            $('cutFormula').disabled=crop.width<10||crop.height<10;
        }
        $('sheetPages').addEventListener('pointermove',event=>{if(start&&start.pointerId===event.pointerId)clearSelection(start,position(event,start.entry));});
        $('sheetPages').addEventListener('pointerup',event=>{if(start&&start.pointerId===event.pointerId){clearSelection(start,position(event,start.entry));start=null;}});
        $('sheetPages').addEventListener('pointercancel',clearCrop);
        $('cutFormula').addEventListener('click',async()=>{
            if(!crop||crop.width<10||crop.height<10)return;
            $('cutFormula').disabled=true;
            const current=version,selected=crop,title=$('sheetSource').querySelector('[aria-selected="true"]').textContent.trim();let canvas;
            try {
                canvas=sourceCrop(selected.entry.canvas,selected,title,selected.entry.number);
                const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
                if(current!==version)return;
                if(!blob)throw new Error('Nie udało się wyciąć wzoru.');
                await options.insertImage(blob);$('sheetDialog').close();
            }catch(error){if(current===version){message(error.message);$('cutFormula').disabled=false;}}
            finally{if(canvas)canvas.width=canvas.height=1;}
        });
        $('sheetDialog').addEventListener('close',()=>{
            clearTimeout(pageTimer);version++;resetSearch();clearCrop();stopSheets();clearPages();
            const previous=loadingTask;loadingTask=doc=null;cleanup=cleanup.then(()=>previous?.destroy()).catch(()=>{});
            $('sheetCrop').setAttribute('aria-pressed','false');$('sheetPages').dataset.cropping='false';
        });
        return {pointChanged,setOpen,reset(){clearLastTask();clearStudentTasks();pointChanged();$('lessonMessage').textContent='';if(!$('lessonPanel').hidden)void prepareSource();}};
    }
    window.DSWhiteboardMaterials={bind,sourceCrop};
})();
