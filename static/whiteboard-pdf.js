(function(){
    'use strict';
    let loading;
    function ensure(){
        if(!loading) loading=new Promise((resolve,reject)=>{
            const script=document.createElement('script');
            script.src=new URL('static/lib/jspdf/jspdf.umd.min.js?v=4.2.1',document.baseURI).href;
            script.onload=resolve;script.onerror=()=>{loading=null;script.remove();reject(new Error('Nie udało się wczytać eksportu PDF.'));};
            document.head.appendChild(script);
        });
        return loading;
    }
    async function create(bounds,render,onProgress=()=>{},keepTogether=[]){
        const pages=window.DSWhiteboardModel.pdfPages(bounds,keepTogether);
        await ensure();
        const pdf=new window.jspdf.jsPDF({unit:'mm',format:'a4',compress:true});
        pdf.setProperties({title:'Tablica - Delta Sigma',creator:'Delta Sigma'});
        for(let i=0;i<pages.length;i++){
            onProgress(i+1,pages.length);
            const canvas=await render(pages[i]);
            if(i) pdf.addPage();
            const image=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
            if(!image)throw new Error('Nie udało się przygotować strony PDF.');
            pdf.addImage(new Uint8Array(await image.arrayBuffer()),'PNG',10,10,190,190*pages[i].height/pages[i].width,`page-${i}`,'FAST');
            canvas.width=canvas.height=1;
            await new Promise(resolve=>setTimeout(resolve,0));
        }
        return pdf.output('blob');
    }
    window.DSWhiteboardPdf={create};
})();
