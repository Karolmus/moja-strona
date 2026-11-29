(function(root,factory){
    const header=factory();
    if(typeof module==='object'&&module.exports)module.exports=header;
    else root.DSWhiteboardHeader=header;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
    function svg(value){
        const width=value.width,height=value.height||56;
        const base=value.section==='praca_domowa'?'#d99595':value.section==='zadania_powtorkowe'?'#ecd0b2':value.course==='eo'?'#b2d699':'#d5b8ea';
        const titleWidth=Math.max(1,width-340),topicWidth=210;
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} 56">
<defs><linearGradient id="bg"><stop stop-color="${base}"/><stop offset="1" stop-color="#fff"/></linearGradient>
<clipPath id="title"><rect x="12" y="8" width="${titleWidth}" height="40"/></clipPath>
<clipPath id="topic"><rect x="${width-310}" y="8" width="${topicWidth}" height="40"/></clipPath></defs>
<rect x=".5" y=".5" width="${width-1}" height="55" rx="6" fill="url(#bg)" stroke="#172638"/>
<g font-family="Arial,sans-serif" font-weight="700" fill="#172638">
<text x="12" y="33" font-size="14" clip-path="url(#title)">${escape(value.title)}</text>
<text x="${width-100}" y="33" font-size="13" text-anchor="end" clip-path="url(#topic)">${escape(value.topic)}</text>
${value.maxPoints?`<rect x="${width-85}" y="13" width="73" height="30" rx="15" fill="#ffffffcc" stroke="#d9e1ea"/>
<text x="${width-48.5}" y="33" font-size="12" text-anchor="middle" fill="#64748b">0-${escape(value.maxPoints)} pkt</text>`:''}
</g></svg>`;
    }
    return {svg};
});
