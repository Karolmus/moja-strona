(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardImport=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const imageLimit=4*1024*1024;
    function pages(text,total){
        const selected=new Set();
        if(!Number.isInteger(total)||total<1||!String(text).trim())throw new Error('Wybierz strony.');
        for(const part of String(text).split(',')){
            const match=/^\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*$/.exec(part);
            if(!match)throw new Error('Podaj strony, np. 1, 3-5.');
            const first=Number(match[1]),last=Number(match[2]||match[1]);
            if(first<1||last>total||first>last)throw new Error('Nieprawidłowy zakres stron.');
            if(last-first>=30)throw new Error('Jednorazowo wstaw maksymalnie 30 stron.');
            for(let i=first;i<=last;i++)selected.add(i);
            if(selected.size>30)throw new Error('Jednorazowo wstaw maksymalnie 30 stron.');
        }
        return [...selected].sort((a,b)=>a-b);
    }
    function selectionText(values){
        const sorted=[...new Set(values)].sort((a,b)=>a-b),parts=[];
        for(let i=0;i<sorted.length;i++){
            const first=sorted[i];let last=first;
            while(sorted[i+1]===last+1)last=sorted[++i];
            parts.push(first===last?String(first):`${first}-${last}`);
        }
        return parts.join(', ');
    }
    function pageSize(page,viewport){
        const scale=Math.min(Math.max(1,viewport.width-32)/page.width,Math.max(1,viewport.height-32)/page.height);
        return {width:Math.round(page.width*scale*100)/100,height:Math.round(page.height*scale*100)/100};
    }
    const encode=(canvas,type,quality)=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Nie udało się przygotować obrazu.')),type,quality));
    async function compressedCanvas(source,original=null){
        const canvas=document.createElement('canvas');
        try{
            let ratio=Math.min(1,4096/Math.max(source.width,source.height),Math.sqrt(12000000/(source.width*source.height)));
            for(let attempt=0;attempt<5;attempt++){
                canvas.width=Math.max(1,Math.round(source.width*ratio));canvas.height=Math.max(1,Math.round(source.height*ratio));
                const context=canvas.getContext('2d');context.imageSmoothingQuality='high';context.drawImage(source,0,0,canvas.width,canvas.height);
                const webp=await encode(canvas,'image/webp',.94);
                // Keep an already smaller original instead of repeatedly recompressing it.
                if(original&&ratio===1&&original.size<=imageLimit&&original.size<=webp.size*1.1)return original;
                if(webp.size<=imageLimit)return webp;
                ratio*=.75;
            }
            throw new Error('Nie udało się zmniejszyć obrazu do 4 MB.');
        }finally{canvas.width=canvas.height=1;}
    }
    async function compress(file){
        if(!file||file.size>32*1024*1024)throw new Error('Obraz może mieć maksymalnie 32 MB przed kompresją.');
        const type=file.type||({'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp'}[String(file.name||'').split('.').pop().toLowerCase()]);
        if(!['image/png','image/jpeg','image/webp'].includes(type))throw new Error('Wybierz PNG, JPG, WebP lub PDF.');
        let image;try{image=await createImageBitmap(file);}catch(_error){throw new Error('Nieprawidłowy plik obrazu.');}
        try{return await compressedCanvas(image,file);}finally{image.close();}
    }
    function bindClipboard(options){
        const pending=[];let running=false,timer=null;
        const available=()=>options.available?options.available():options.ready();
        async function drain(){
            if(running)return;
            running=true;
            try{
                while(pending.length){
                    const entry=pending[0];
                    if(entry.token!==options.token?.()||!available()){pending.shift();continue;}
                    if(!options.ready()||document.querySelector('dialog[open]')){
                        if(timer===null)timer=setTimeout(()=>{timer=null;void drain();},100);
                        return;
                    }
                    pending.shift();
                    try{await options.insert(entry.file);}catch(error){options.toast(error.message);}
                }
            }finally{running=false;}
        }
        document.addEventListener('paste',event=>{
            const target=event.target?.getClientRects&&!event.target.getClientRects().length?document.body:event.target;
            if(event.defaultPrevented||!available()||document.querySelector('dialog[open]')||target?.isContentEditable||target?.closest?.('math-field,.inline-editor')||
                /^(TEXTAREA|SELECT)$/.test(target?.tagName)||target?.tagName==='INPUT'&&!['range','color','checkbox','radio','button','submit','file'].includes(target.type))return;
            const supported=file=>file&&(file.type.startsWith('image/')||file.type==='application/pdf'||/\.(png|jpe?g|webp|pdf)$/i.test(file.name||''));
            // Clipboard items must be read during the paste event, before waiting for a save.
            const file=[...(event.clipboardData?.items||[])].filter(item=>item.kind==='file').map(item=>item.getAsFile()).find(supported)||
                [...(event.clipboardData?.files||[])].find(supported);
            const token=options.token?.();
            const enqueue=file=>{
                if(!file||token!==options.token?.()||!available())return;
                if(pending.length>=8){options.toast('Poczekaj na wklejenie poprzednich obrazów.');return;}
                pending.push({file,token});if(!options.ready()||running)options.toast('Obraz czeka na wklejenie.');void drain();
            };
            if(file){event.preventDefault();enqueue(file);return;}
            const hasImage=[...(event.clipboardData?.items||[])].some(item=>item.kind==='file'||item.type?.startsWith('image/'))||[...(event.clipboardData?.types||[])].includes('Files');
            if(hasImage&&typeof navigator!=='undefined'&&navigator.clipboard?.read){
                void navigator.clipboard.read().then(async items=>{
                    for(const item of items)for(const type of item.types)if(type.startsWith('image/')){enqueue(await item.getType(type));return;}
                }).catch(()=>options.toast('Nie udało się odczytać obrazu ze schowka.'));
            }
        });
    }
    function bind(options){
        const $=id=>document.getElementById(id),dialog=$('importPdfDialog');
        let loading=null,doc=null,renderTask=null,token=null,busy=false,running=false,cancelled=false,session=0;
        let observer=null,thumbnailQueue=[],thumbnailWorker=0,previewSequence=0,previewTask=null;
        let selected=new Set();const cards=new Map(),thumbnailTasks=new Set(),thumbnailUrls=new Set();
        const message=text=>{$('importPdfMessage').textContent=text;};
        const valid=(current=session)=>!cancelled&&current===session&&options.token()===token;
        function stopPreviews(){
            observer?.disconnect();observer=null;thumbnailQueue=[];thumbnailWorker=0;
            thumbnailTasks.forEach(task=>task.cancel());thumbnailTasks.clear();
            previewSequence++;previewTask?.cancel();previewTask=null;
        }
        function clearGallery(){
            stopPreviews();cards.clear();selected.clear();$('importPdfThumbnails').replaceChildren();
            thumbnailUrls.forEach(url=>URL.revokeObjectURL(url));thumbnailUrls.clear();
            $('importPdfPreview').hidden=true;$('importPdfLayout').dataset.preview='false';
            $('importPdfPreviewCanvas').width=$('importPdfPreviewCanvas').height=1;
        }
        function syncSelection(){
            for(const [number,card] of cards){card.input.checked=selected.has(number);card.root.dataset.selected=String(card.input.checked);card.input.disabled=running;}
            $('insertPdfPages').textContent=`Wstaw strony (${selected.size})`;
            $('insertPdfPages').disabled=running||!selected.size;$('importPdfAll').disabled=running||!doc||doc.numPages>30;$('importPdfNone').disabled=running||!selected.size;
        }
        function readSelection(){
            if(!doc||running)return;
            try{selected=new Set(pages($('importPdfPages').value,doc.numPages));$('importPdfPages').removeAttribute('aria-invalid');message('');syncSelection();}
            catch(_error){$('importPdfPages').setAttribute('aria-invalid','true');$('insertPdfPages').disabled=true;}
        }
        function selectPages(values){
            selected=new Set(values);$('importPdfPages').value=selectionText(selected);$('importPdfPages').removeAttribute('aria-invalid');message('');syncSelection();
        }
        async function renderThumbnail(number,current){
            const card=cards.get(number),document=doc,canvas=$('importPdfThumbnails').ownerDocument.createElement('canvas');let page,task;
            try{
                page=await document.getPage(number);if(!valid(current))return;
                const base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(170/base.width,220/base.height)});
                canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
                task=page.render({canvasContext:canvas.getContext('2d'),viewport,background:'white'});thumbnailTasks.add(task);await task.promise;
                const blob=await encode(canvas,'image/webp',.85);if(!valid(current))return;
                const url=URL.createObjectURL(blob);thumbnailUrls.add(url);card.image.src=url;card.root.dataset.ready='true';
            }catch(error){if(valid(current)&&error.name!=='RenderingCancelledException')card.root.dataset.error='true';}
            finally{if(task)thumbnailTasks.delete(task);canvas.width=canvas.height=1;page?.cleanup();}
        }
        async function renderThumbnails(){
            const current=session;if(thumbnailWorker===current)return;thumbnailWorker=current;
            try{while(valid(current)&&!running&&thumbnailQueue.length)await renderThumbnail(thumbnailQueue.shift(),current);}
            finally{if(thumbnailWorker===current)thumbnailWorker=0;}
        }
        async function previewPage(number){
            if(!doc||running||!valid())return;
            const current=session,sequence=++previewSequence,previous=previewTask;previewTask=null;previous?.cancel();
            $('importPdfPreview').hidden=false;$('importPdfLayout').dataset.preview='true';$('importPdfPreviewNumber').textContent=`Strona ${number}`;
            $('importPdfPreviewMessage').textContent='Wczytywanie...';
            try{
                await previous?.promise.catch(()=>{});if(!valid(current)||sequence!==previewSequence)return;
                const page=await doc.getPage(number);if(!valid(current)||sequence!==previewSequence)return;
                const base=page.getViewport({scale:1}),viewport=page.getViewport({scale:Math.min(1400/base.width,1800/base.height)}),canvas=$('importPdfPreviewCanvas');
                canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
                const task=page.render({canvasContext:canvas.getContext('2d'),viewport,background:'white'});previewTask=task;await task.promise;
                if(valid(current)&&sequence===previewSequence)$('importPdfPreviewMessage').textContent='';
            }catch(error){if(valid(current)&&sequence===previewSequence&&error.name!=='RenderingCancelledException')$('importPdfPreviewMessage').textContent='Nie udało się wyświetlić strony.';}
        }
        function buildGallery(){
            const root=$('importPdfThumbnails');
            observer=new IntersectionObserver(entries=>{
                for(const entry of entries)if(entry.isIntersecting){observer?.unobserve(entry.target);thumbnailQueue.push(Number(entry.target.dataset.page));}
                void renderThumbnails();
            },{root,rootMargin:'180px'});
            for(let number=1;number<=doc.numPages;number++){
                const card=document.createElement('div'),label=document.createElement('label'),input=document.createElement('input'),image=document.createElement('img'),caption=document.createElement('span'),preview=document.createElement('button'),icon=document.createElement('img');
                card.className='pdf-page-card';card.dataset.page=number;input.type='checkbox';input.setAttribute('aria-label',`Wstaw stronę ${number}`);
                image.className='pdf-page-thumbnail';image.alt=`Strona ${number}`;image.decoding='async';image.loading='lazy';caption.textContent=String(number);
                input.addEventListener('change',()=>{
                    const next=new Set(selected);if(input.checked)next.add(number);else next.delete(number);
                    if(next.size>30){input.checked=false;message('Jednorazowo wstaw maksymalnie 30 stron.');return;}selectPages(next);
                });
                preview.type='button';preview.className='icon-button pdf-page-preview';preview.setAttribute('aria-label',`Podgląd strony ${number}`);preview.dataset.tooltip=`Podgląd strony ${number}`;
                icon.src='static/icons/board/zoom-in.svg';icon.alt='';preview.appendChild(icon);preview.addEventListener('click',()=>void previewPage(number));
                label.append(input,image,caption);card.append(label,preview);root.appendChild(card);cards.set(number,{root:card,input,image});observer.observe(card);
            }
        }
        async function close(){
            cancelled=true;session++;clearGallery();renderTask?.cancel();const previous=loading;loading=doc=renderTask=null;
            dialog.close();$('importPdfPages').value='';message('');
            try{await previous?.destroy();}catch(_error){}
            finally{if(busy){busy=false;options.busy(false);}}
        }
        async function open(file){
            if(busy||!options.ready())return;
            if(file.size>50*1024*1024)throw new Error('PDF może mieć maksymalnie 50 MB.');
            const current=++session;clearGallery();
            token=options.token();cancelled=false;busy=true;options.busy(true);$('insertPdfPages').disabled=true;
            $('importPdfAll').disabled=$('importPdfNone').disabled=true;
            $('importPdfTitle').textContent=file.name||'PDF';$('importPdfCount').textContent='';$('importPdfPages').disabled=true;$('importPdfPages').value='';message('Wczytywanie...');dialog.showModal();
            try{
                const pdfjs=await import('./lib/pdfjs/pdf.mjs?v=6.5.438');
                if(!valid(current))return;
                pdfjs.GlobalWorkerOptions.workerSrc=new URL('static/lib/pdfjs/pdf.worker.mjs?v=6.5.438',document.baseURI).href;
                const data=new Uint8Array(await file.arrayBuffer());if(!valid(current))return;
                loading=pdfjs.getDocument({data,isEvalSupported:false,useWasm:false,disableFontFace:true,
                    standardFontDataUrl:new URL('static/lib/pdfjs/standard_fonts/',document.baseURI).href});
                const next=await loading.promise;if(!valid(current))return;doc=next;
                $('importPdfCount').textContent=`Liczba stron: ${doc.numPages}`;$('importPdfPages').disabled=false;
                buildGallery();selectPages(doc.numPages<=30?Array.from({length:doc.numPages},(_,i)=>i+1):[1]);
                message('');$('importPdfPages').focus();
            }catch(error){if(valid(current))message(error.name==='PasswordException'?'PDF jest chroniony hasłem. Wybierz kopię bez hasła.':'Nie udało się wczytać PDF.');}
        }
        $('importPdfPages').addEventListener('input',readSelection);
        $('importPdfAll').addEventListener('click',()=>{if(doc&&doc.numPages<=30)selectPages(Array.from({length:doc.numPages},(_,i)=>i+1));});
        $('importPdfNone').addEventListener('click',()=>selectPages([]));
        $('closePdfPreview').addEventListener('click',()=>{previewSequence++;previewTask?.cancel();$('importPdfPreview').hidden=true;$('importPdfLayout').dataset.preview='false';});
        $('importPdfForm').addEventListener('submit',async event=>{
            event.preventDefault();if(!doc||running||!valid())return;
            let selected;try{selected=pages($('importPdfPages').value,doc.numPages);}catch(error){message(error.message);return;}
            const current=session;running=true;stopPreviews();syncSelection();$('importPdfPages').disabled=true;
            let inserted=0,at=null,first=null;
            const available=options.viewport();
            try{
                for(const number of selected){
                    if(!valid(current))break;message(`Wstawianie: ${inserted+1} / ${selected.length}`);
                    const page=await doc.getPage(number);if(!valid(current))break;
                    const base=page.getViewport({scale:1}),scale=Math.min(2400/base.width,4096/Math.max(base.width,base.height),Math.sqrt(12000000/(base.width*base.height)));
                    const display=pageSize(base,available);
                    at=at?{x:first.x+(first.width-display.width)/2,y:at.y}:options.position(display);
                    const viewport=page.getViewport({scale}),canvas=document.createElement('canvas');
                    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
                    try{
                        renderTask=page.render({canvasContext:canvas.getContext('2d'),viewport,background:'white'});await renderTask.promise;
                        const blob=await compressedCanvas(canvas);if(!valid(current))break;
                        const value=await options.insert(blob,at,true,()=>valid(current),display);if(!value||!valid(current))break;
                        first=first||value;at={x:at.x,y:value.y+value.height+84};inserted++;
                        $('importPdfPages').value=selectionText(selected.slice(inserted));
                    }finally{canvas.width=canvas.height=1;page.cleanup();renderTask=null;}
                }
                if(first&&valid(current))options.focus(first);
                if(valid(current))await close();if(inserted)options.toast(`Wstawiono stron: ${inserted}`);
            }catch(error){
                if(valid(current)){running=false;selectPages(selected.slice(inserted));message(`${inserted?`Wstawiono ${inserted} stron. `:''}${error.message}`);$('importPdfPages').disabled=false;}
            }finally{running=false;}
        });
        dialog.addEventListener('cancel',event=>{event.preventDefault();void close();});
        $('cancelPdfImport').addEventListener('click',()=>void close());
        async function insert(file,at=null){
            if(!file||!options.ready())return;
            try{if(file.type==='application/pdf'||/\.pdf$/i.test(file.name||''))await open(file);else return await options.insert(file,at);}
            catch(error){options.toast(error.message);}
        }
        $('insertDocument').addEventListener('click',()=>{if(options.ready())$('imageFile').click();});
        $('insertPhonePhoto').addEventListener('click',()=>{if(options.ready())$('phoneImageFile').click();});
        $('phoneImageFile').addEventListener('change',event=>{void insert(event.target.files[0]);event.target.value='';});
        $('imageFile').addEventListener('change',event=>{void insert(event.target.files[0]);event.target.value='';});
        if(options.clipboard!==false)bindClipboard({...options,insert});
        let dropping=false;
        $('boardCanvas').addEventListener('dragover',event=>{
            event.preventDefault();
            if(!options.ready()){if(event.dataTransfer)event.dataTransfer.dropEffect='none';return;}
            if(event.dataTransfer)event.dataTransfer.dropEffect='copy';
            options.previewDrop?.(options.dropPoint(event));
        });
        $('boardCanvas').addEventListener('dragleave',event=>{
            if(!dropping&&!$('boardCanvas').contains(event.relatedTarget))options.previewDrop?.(null);
        });
        $('boardCanvas').addEventListener('drop',event=>{
            event.preventDefault();if(!options.ready()){options.previewDrop?.(null);return;}
            const file=event.dataTransfer.files?.[0]||[...(event.dataTransfer.items||[])].find(item=>item.kind==='file')?.getAsFile();
            if(!file){options.previewDrop?.(null);options.toast('Przeciągnięty obraz nie zawiera pliku. Skopiuj go i wklej na tablicę.');return;}
            const at=options.dropPoint(event),current=options.token?.();dropping=true;options.previewDrop?.(at);
            void insert(file,at).finally(()=>{dropping=false;if(current===options.token?.())options.previewDrop?.(null);});
        });
        document.addEventListener('dragend',()=>{if(!dropping)options.previewDrop?.(null);});
        return {close,insert};
    }
    return {pages,selectionText,pageSize,compress,compressedCanvas,bindClipboard,bind};
});
