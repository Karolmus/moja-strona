(function(){
    'use strict';
    const params=new URLSearchParams(location.hash.slice(1)),token=params.get('access');
    const active=params.has('access');
    function targetFor(path){
        const target=new URL(path,window.DS_API_BASE_URL+'/');
        if(target.origin!==new URL(window.DS_API_BASE_URL).origin||!/^\/api\/boards(?:\/|$)/.test(target.pathname)||!token||!/^[A-Za-z0-9_-]{43}$/.test(token)){
            const error=new Error('Link do tablic jest nieprawidłowy lub został wyłączony.');error.status=403;throw error;
        }
        return target;
    }
    async function fetchBoard(path,options={},blob=false){
        const target=targetFor(path);
        const response=await fetch(target.href,{...options,credentials:'omit',redirect:'error',
            headers:{...(!blob?{'Content-Type':'application/json'}:{}),...options.headers,'X-Board-Access':token}});
        if(response.ok&&blob)return response.blob();
        const result=await response.json().catch(()=>null);
        if(!response.ok||result?.error){const error=new Error(result?.error||'Nie udało się połączyć z tablicą.');error.status=response.status;error.payload=result;throw error;}
        return result;
    }
    window.DSWhiteboardAccess={active,fragment:active?'#'+params.toString():'',
        request:(path,options)=>fetchBoard(path,options),blob:path=>fetchBoard(path,{},true),
        upload:async(path,body,onProgress)=>window.DSWhiteboardUpload.send(targetFor(path).href,{body,onProgress,
            headers:{'Content-Type':body.type||'application/octet-stream','X-Board-Access':token}})};
})();
