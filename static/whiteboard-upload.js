(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardUpload=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    function send(url,{body,headers={},credentials=false,onProgress=()=>{},signal,timeout=60000}){
        return new Promise((resolve,reject)=>{
            const xhr=new XMLHttpRequest();let done=false;
            const finish=(error,value)=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);error?reject(error):resolve(value);};
            const failure=(message,status=0,payload=null)=>Object.assign(new Error(message),{status,payload});
            const abort=()=>xhr.abort();
            if(signal?.aborted){finish(failure('Przerwano wysyłanie obrazu.'));return;}
            xhr.open('POST',url);xhr.withCredentials=credentials;xhr.timeout=timeout;
            for(const [name,value] of Object.entries(headers))xhr.setRequestHeader(name,value);
            xhr.upload.onprogress=event=>{if(!done&&event.lengthComputable&&event.total>0)onProgress(Math.floor(event.loaded/event.total*100));};
            xhr.upload.onload=()=>{if(!done)onProgress(100);};
            xhr.onload=()=>{
                let result=null;try{result=JSON.parse(xhr.responseText);}catch(_error){}
                if(xhr.responseURL&&new URL(xhr.responseURL).href!==new URL(url).href){finish(failure('Nieprawidłowy adres odpowiedzi serwera.'));return;}
                if(xhr.status<200||xhr.status>=300||!result||result.error){finish(failure(result?.error||'Nie udało się wysłać obrazu.',xhr.status,result));return;}
                if(!done)onProgress(100);finish(null,result);
            };
            xhr.onerror=()=>finish(failure('Nie udało się wysłać obrazu. Sprawdź połączenie.'));
            xhr.ontimeout=()=>finish(failure('Wysyłanie obrazu trwało zbyt długo. Spróbuj ponownie.'));
            xhr.onabort=()=>finish(failure('Przerwano wysyłanie obrazu.'));
            signal?.addEventListener('abort',abort,{once:true});onProgress(0);xhr.send(body);
        });
    }
    function indicator(root){
        const row=document.createElement('div'),label=document.createElement('span'),value=document.createElement('output'),bar=document.createElement('progress');
        row.className='image-upload-row';bar.max=100;bar.setAttribute('aria-label','Wysyłanie obrazu');label.textContent='Przygotowywanie obrazu…';row.append(label,value,bar);root.append(row);root.hidden=false;
        let last=-1;
        return {
            progress(percent){percent=Math.max(0,Math.min(100,percent));if(percent===last)return;last=percent;bar.value=percent;value.textContent=percent+'%';label.textContent=percent===100?'Przetwarzanie obrazu…':'Wysyłanie obrazu';},
            close(success=false){const remove=()=>{row.remove();root.hidden=!root.childElementCount;};if(success)setTimeout(remove,500);else remove();}
        };
    }
    return {send,indicator};
});
