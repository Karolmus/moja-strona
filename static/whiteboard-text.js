(function(){
    'use strict';
    let loading;
    function ensure(){
        if(loading)return loading;
        loading=new Promise((resolve,reject)=>{
            const script=document.createElement('script');
            script.src=new URL('static/lib/mathlive/mathlive.min.js?v=0.111.4',document.baseURI).href;
            script.onload=()=>{
                try{
                    const Field=window.MathfieldElement;
                    Field.soundsDirectory=null;Field.keypressVibration=false;Field.computeEngine=null;
                    resolve();
                }catch(_error){loading=null;reject(new Error('Nie udało się wczytać edytora.'));}
            };
            script.onerror=()=>{script.remove();loading=null;reject(new Error('Nie udało się wczytać edytora.'));};
            document.head.appendChild(script);
        });
        return loading;
    }
    function fromText(text){
        const escape=char=>({'\\':'\\backslash{}','{':'\\{','}':'\\}','$':'\\$','&':'\\&','#':'\\#','%':'\\%','_':'\\_','^':'\\textasciicircum{}','~':'\\textasciitilde{}'}[char]);
        return '\\displaylines{'+String(text||'').split('\n').map(line=>'\\text{'+line.replace(/[\\{}$&#%_^~]/g,escape)+'}').join('\\\\')+'}';
    }
    function body(tex){return tex.startsWith('\\displaylines{')&&tex.endsWith('}')?tex.slice(14,-1):tex;}
    function content(tex){return body(tex).replace(/\\text\{\s*\}/g,'').replace(/\\\\/g,'').trim();}
    function renderTex(tex){
        const value=body(tex).replace(/\\placeholder(?:\[[^\]]*\])?\{[^{}]*\}/g,'\\square');
        if(!tex.startsWith('\\displaylines{'))return value;
        let depth=0,environments=0,last=0;const rows=[];
        for(const match of value.matchAll(/\\(?:begin|end)\{[^}]+\}|\\\\|\\[{}]|[{}]/g)){
            const token=match[0];
            if(token.startsWith('\\begin'))environments++;
            else if(token.startsWith('\\end'))environments--;
            else if(token==='{')depth++;
            else if(token==='}')depth--;
            else if(token==='\\\\'&&!depth&&!environments){rows.push(value.slice(last,match.index));last=match.index+2;}
        }
        rows.push(value.slice(last));
        return '\\begin{aligned}&'+rows.join('\\\\&')+'\\end{aligned}';
    }
    function bind(field,{change,submit,cancel,resize=()=>{}}){
        let geometryBound=false;
        field.addEventListener('keydown',event=>{
            if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();cancel();return;}
            if(event.key==='Enter'){
                event.preventDefault();event.stopImmediatePropagation();
                if(event.ctrlKey||event.metaKey)submit();else field.executeCommand?.('addRowAfter');
            }
        },true);
        field.addEventListener('input',change);
        field.addEventListener('move-out',event=>event.preventDefault());
        return {async open(value,valid=()=>true){
            await ensure();
            if(!valid())return false;
            field.smartMode=true;field.smartFence=true;field.smartSuperscript=false;
            field.mathVirtualKeyboardPolicy=window.matchMedia('(pointer:coarse)').matches?'auto':'manual';field.mathModeSpace='\\:';field.menuItems=[];
            if(!geometryBound){window.mathVirtualKeyboard.addEventListener('geometrychange',resize);geometryBound=true;}
            field.setValue(value||'\\displaylines{}',{silenceNotifications:true});
            field.position=field.lastOffset;field.focus();
            return true;
        }};
    }
    window.DSWhiteboardText={ensure,fromText,content,renderTex,bind};
})();
