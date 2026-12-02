(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;
    else root.DSWhiteboardSheetSearch=api;
})(typeof window==='undefined'?globalThis:window,function(){
    'use strict';
    function normalize(value){
        return String(value).normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/ł/g,'l').replace(/\s+/g,' ').trim();
    }
    function index(content,viewport){
        let text='',previous=null;const spans=[];
        for(const item of content.items){
            if(typeof item.str!=='string')continue;
            const value=normalize(item.str);
            if(!value){if(previous&&/\s/.test(item.str))previous=null;continue;}
            const t=item.transform,h=item.height||Math.hypot(t[2],t[3]),style=content.styles[item.fontName]||{};
            const adjacent=previous&&!previous.hasEOL&&!/\s$/.test(previous.str)&&!/^\s/.test(item.str)&&
                Math.abs(previous.transform[5]-t[5])<h*.25&&Math.abs(t[4]-previous.transform[4]-previous.width)<h*.15;
            if(text&&!adjacent)text+=' ';
            const start=text.length;text+=value;
            const rect=[...viewport.convertToViewportPoint(t[4],t[5]+h*(style.descent??-.2)),...viewport.convertToViewportPoint(t[4]+item.width,t[5]+h*(style.ascent??.9))];
            spans.push({start,end:text.length,rect:{x:Math.min(rect[0],rect[2])/viewport.width,y:Math.min(rect[1],rect[3])/viewport.height,
                width:Math.abs(rect[2]-rect[0])/viewport.width,height:Math.abs(rect[3]-rect[1])/viewport.height}});
            previous=item;
        }
        return {text,spans};
    }
    function find(indexed,query){
        const needle=normalize(query),matches=[];if(!needle)return matches;
        let offset=0,span=0;
        while((offset=indexed.text.indexOf(needle,offset))>=0){
            const end=offset+needle.length,rects=[];
            while(span<indexed.spans.length&&indexed.spans[span].end<=offset)span++;
            for(let i=span;i<indexed.spans.length&&indexed.spans[i].start<end;i++)rects.push(indexed.spans[i].rect);
            matches.push({rects});offset=end;
        }
        return matches;
    }
    return {normalize,index,find};
});
