(function(root,factory){
    const api=factory();
    if(typeof module==='object'&&module.exports)module.exports=api;else root.DSWhiteboardCalendar=api;
})(typeof window==='object'?window:this,function(){
    'use strict';
    const zone='Europe/Warsaw';
    const dateParts=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:zone});
    const monthLabel=new Intl.DateTimeFormat('pl-PL',{month:'long',year:'numeric',timeZone:'UTC'});
    const weekday=new Intl.DateTimeFormat('pl-PL',{weekday:'long',timeZone:'UTC'});
    const fullDate=new Intl.DateTimeFormat('pl-PL',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:zone});
    const clock=new Intl.DateTimeFormat('pl-PL',{hour:'2-digit',minute:'2-digit',timeZone:zone});
    const plural=new Intl.PluralRules('pl-PL');
    const shortDate=new Intl.DateTimeFormat('pl-PL',{day:'numeric',month:'short',timeZone:'UTC'});
    const countLabel=count=>`${count} ${{one:'tablica',few:'tablice',many:'tablic',other:'tablic'}[plural.select(count)]}`;
    function dayKey(stamp){
        const date=new Date(stamp);if(!Number.isFinite(date.getTime()))return '';
        const parts=Object.fromEntries(dateParts.formatToParts(date).map(part=>[part.type,part.value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
    }
    function monthDate(month){
        if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new Error('Nieprawidłowy miesiąc.');
        return new Date(month+'-01T12:00:00Z');
    }
    function shiftMonth(month,delta){
        const date=monthDate(month);date.setUTCMonth(date.getUTCMonth()+delta);return date.toISOString().slice(0,7);
    }
    function weekKey(day){
        const date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);return date.toISOString().slice(0,10);
    }
    function monthCells(month){
        const first=monthDate(month),offset=(first.getUTCDay()+6)%7,last=monthDate(shiftMonth(month,1));last.setUTCDate(0);
        return Array.from({length:Math.ceil((offset+last.getUTCDate())/7)*7},(_,index)=>{
            const date=new Date(first);date.setUTCDate(index-offset+1);
            const key=date.toISOString().slice(0,10);
            return {key,day:date.getUTCDate(),weekday:weekday.format(date),outside:key.slice(0,7)!==month,weekend:index%7>=5};
        });
    }
    function monthBoards(boards,month){
        return boards.filter(board=>dayKey(board.created_at).slice(0,7)===month)
            .sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||String(b.id).localeCompare(String(a.id)));
    }
    function bind({fragment='',formatBytes,showDetails=false,initialMonth='',onMonthChange=()=>{},onCreate=null,canCreate=()=>true,now=()=>new Date()}){
        const $=id=>document.getElementById(id),list=$('boardLibraryList');
        const element=(tag,className)=>{const node=document.createElement(tag);if(className)node.className=className;return node;};
        let boards=[],owner=null,month='',renderedMonth='',signature='',days=new Map(),links=new Map(),weeks=new Map();
        const expansion=new Map();
        const create=showDetails&&onCreate?element('button','board-calendar-create'):null;
        if(create){
            create.type='button';create.setAttribute('aria-label','Dodaj dzisiejszą tablicę');create.title='Dodaj tablicę';
            const icon=element('img');icon.src='static/icons/board/plus.svg';icon.alt='';create.append(icon);create.addEventListener('click',onCreate);
        }
        list.dataset.weekly=String(showDetails);
        function expand(key,value,focusDay){
            expansion.set(key,value);signature='';render();
            if(focusDay)days.get(focusDay)?.entries.children[0]?.focus();
        }
        function render(){
            const today=dayKey(now()),currentWeek=weekKey(today),cells=monthCells(month);
            const visible=showDetails?boards.filter(board=>{
                const key=dayKey(board.created_at);return key>=cells[0].key&&key<=cells.at(-1).key;
            }).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||String(b.id).localeCompare(String(a.id))):monthBoards(boards,month);
            const next=JSON.stringify([owner,month,today,create?canCreate():null,visible.map(({id,title,created_at,total_bytes,storage_bytes,student_name,homework})=>[id,title,created_at,homework||'',showDetails?total_bytes:null,showDetails?storage_bytes:null,showDetails?student_name:null])]);
            if(next===signature)return;signature=next;
            const title=monthLabel.format(monthDate(month));$('boardCalendarTitle').textContent=title.charAt(0).toUpperCase()+title.slice(1);
            $('boardCalendarCount').textContent=countLabel(visible.length);
            $('boardCalendarEmpty').hidden=visible.length>0;
            if(month!==renderedMonth){
                renderedMonth=month;days=new Map();weeks=new Map();
                const nodes=cells.map(day=>{
                    const cell=element('section','board-calendar-day'),label=element('time','board-calendar-date'),number=element('span','board-calendar-number'),name=element('span','board-calendar-weekday'),entries=element('div','board-calendar-entries');
                    cell.dataset.date=day.key;cell.dataset.outside=String(day.outside);cell.dataset.weekend=String(day.weekend);
                    label.dateTime=day.key;number.textContent=String(day.day);name.textContent=day.weekday;
                    label.append(number,name);cell.append(label,entries);days.set(day.key,{cell,label,entries});
                    if(day.outside&&!showDetails)cell.setAttribute('aria-hidden','true');
                    if(showDetails){
                        const count=element('button','board-calendar-day-count');count.type='button';
                        count.addEventListener('click',()=>expand(weekKey(day.key),true,day.key));cell.append(count);days.get(day.key).count=count;
                    }
                    return cell;
                });
                if(showDetails){
                    const groups=[];
                    for(let index=0;index<cells.length;index+=7){
                        const start=cells[index].key,end=cells[index+6].key,group=element('section','board-calendar-week-group'),toggle=element('button','board-calendar-week-toggle');
                        const range=element('strong'),current=element('span','board-calendar-current-week'),count=element('span','board-calendar-week-count'),icon=element('img'),body=element('div','board-calendar-week-days');
                        group.dataset.week=start;body.id='board-week-'+start;toggle.type='button';toggle.setAttribute('aria-controls',body.id);
                        range.textContent=`${shortDate.format(new Date(start+'T12:00:00Z'))} - ${shortDate.format(new Date(end+'T12:00:00Z'))}`;
                        current.textContent='Bieżący tydzień';icon.src='static/icons/board/chevron-down.svg';icon.alt='';
                        toggle.append(range,current,count,icon);toggle.addEventListener('click',()=>expand(start,!(expansion.get(start)??start===weekKey(dayKey(now())))));
                        body.append(...nodes.slice(index,index+7));group.append(toggle,body);groups.push(group);weeks.set(start,{group,toggle,current,count,end});
                    }
                    list.replaceChildren(...groups);
                }else list.replaceChildren(...nodes);
            }
            const grouped=new Map();
            for(const board of visible){const key=dayKey(board.created_at);if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(board);}
            for(const [key,{group,toggle,current,count,end}] of weeks){
                const total=visible.filter(board=>{const day=dayKey(board.created_at);return day>=key&&day<=end;}).length;
                const active=key===currentWeek,open=expansion.get(key)??active;
                group.dataset.current=String(active);group.dataset.expanded=String(open);group.dataset.empty=String(!total);
                toggle.setAttribute('aria-expanded',String(open));current.hidden=!active;count.textContent=countLabel(total);
            }
            if(showDetails){
                const ordered=[...weeks].sort(([a],[b])=>Number(b===currentWeek)-Number(a===currentWeek)||b.localeCompare(a)).map(([_key,week])=>week.group);
                if(ordered.some((group,index)=>list.children[index]!==group))list.replaceChildren(...ordered);
            }
            const keep=new Set();
            for(const [key,{cell,label,entries,count}] of days){
                const isToday=key===today;cell.dataset.today=String(isToday);
                if(isToday)label.setAttribute('aria-current','date');else label.removeAttribute('aria-current');
                const values=grouped.get(key)||[];cell.dataset.empty=String(!values.length);
                if(count){count.hidden=!values.length;count.textContent=String(values.length);count.setAttribute('aria-label',`${countLabel(values.length)}, ${fullDate.format(new Date(key+'T12:00:00Z'))}. Rozwiń tydzień`);}
                const rows=values.map(board=>{
                    keep.add(board.id);let row=links.get(board.id);
                    if(!row){
                        row=element('a','board-calendar-entry');row.dataset.board=board.id;
                        row.href=`tablica.html?board=${encodeURIComponent(board.id)}${fragment}`;
                        row.append(element('strong'));
                        if(showDetails){
                            const details=element('span','board-calendar-meta');details.append(element('time'),element('small','board-library-size'));row.append(details,element('span','board-calendar-student'));
                        }
                        links.set(board.id,row);
                    }
                    const date=new Date(board.created_at);
                    const [title,details]=row.children;
                    if(title.textContent!==board.title)title.textContent=board.title;
                    let label=`${board.title}, ${fullDate.format(date)}`;
                    if(showDetails){
                        const size=formatBytes(board.total_bytes??board.storage_bytes??0),time=clock.format(date);
                        const student=row.children[2];student.hidden=!board.student_name;
                        if(student.textContent!==(board.student_name||''))student.textContent=board.student_name||'';
                        details.children[0].dateTime=board.created_at;
                        if(details.children[0].textContent!==time)details.children[0].textContent=time;
                        if(details.children[1].textContent!==size)details.children[1].textContent=size;
                        label+=`, ${time}, ${size}`;
                        if(board.student_name)label=`${board.student_name}, ${label}`;
                    }
                    let homework=row.children[showDetails?3:1];
                    if(board.homework&&!homework){
                        homework=element('span','board-calendar-homework');
                        const heading=element('b');heading.textContent='Praca domowa';homework.append(heading,element('span'));row.append(homework);
                    }
                    if(homework){
                        homework.hidden=!board.homework;
                        if(homework.children[1].textContent!==(board.homework||''))homework.children[1].textContent=board.homework||'';
                    }
                    if(board.homework)label+=`, praca domowa: ${board.homework}`;
                    row.setAttribute('aria-label',label);
                    return row;
                });
                if(isToday&&create){create.disabled=!canCreate();rows.unshift(create);}
                if(rows.length!==entries.children.length||rows.some((row,index)=>entries.children[index]!==row))entries.replaceChildren(...rows);
            }
            for(const key of links.keys())if(!keep.has(key))links.delete(key);
        }
        function move(delta){month=shiftMonth(month,delta);render();onMonthChange(month);}
        $('boardCalendarPrevious').addEventListener('click',()=>move(-1));
        $('boardCalendarNext').addEventListener('click',()=>move(1));
        $('boardCalendarToday').addEventListener('click',()=>{month=dayKey(now()).slice(0,7);render();onMonthChange(month);});
        return {month:()=>month||initialMonth||dayKey(now()).slice(0,7),render(values,key){
            boards=values;
            if(owner!==key){owner=key;month='';renderedMonth='';signature='';links.clear();expansion.clear();}
            if(!month)month=initialMonth||dayKey([...boards].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0]?.created_at||now()).slice(0,7)||dayKey(now()).slice(0,7);
            render();
        }};
    }
    return {dayKey,weekKey,shiftMonth,monthCells,monthBoards,bind};
});
