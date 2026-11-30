(function(){
    'use strict';
    const root=document.getElementById('nav'),app=document.getElementById('boardApp');
    let loading;
    async function show(){
        try{
            if(!loading)loading=fetch('nav.html?v=20261130-board-calendar',{cache:'no-cache'})
                .then(response=>{if(!response.ok)throw new Error('Nie udało się wczytać menu.');return response.text();})
                .then(async html=>{root.innerHTML=html;await window.refreshAuthNav?.();});
            await loading;
            if(app.dataset.view==='library'&&!app.hidden){root.hidden=false;app.dataset.siteNav='ready';}
        }catch(error){loading=null;console.warn('Whiteboard navigation unavailable',error);}
    }
    window.DSWhiteboardSiteNav={show,hide(){root.hidden=true;}};
})();
