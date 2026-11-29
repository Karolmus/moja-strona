(function(){
    'use strict';
    window.DSTeachers={create({reloadStudents}){
        let teachers=[],ready=false;
        const list=document.getElementById('teacherList'),status=document.getElementById('teacherStatus'),form=document.getElementById('teacherForm');
        const command=async(path,method,body)=>window.apiFetch(path,{method,body:body?JSON.stringify(body):undefined});
        const button=(title,action,danger=false)=>{
            const el=document.createElement('button');el.type='button';el.className=danger?'btn danger':'btn secondary';el.textContent=title;
            el.addEventListener('click',async()=>{el.disabled=true;try{await action();}catch(error){status.textContent=error.message;}finally{el.disabled=false;}});return el;
        };
        function assignment(student){
            const label=document.createElement('label'),select=document.createElement('select');label.className='teacher-assignment';
            label.append(document.createTextNode('Nauczyciel'));select.setAttribute('aria-label',`Nauczyciel: ${student.display_name}`);
            select.add(new Option('Bez przypisania',''));
            teachers.forEach(t=>{const option=new Option(t.display_name,t.id);option.disabled=!t.is_active;select.add(option);});
            select.value=student.teacher_id||'';
            select.disabled=!ready;
            select.addEventListener('change',async()=>{
                const before=student.teacher_id;select.disabled=true;
                try{await command(`/api/admin/students/${student.id}`,'PATCH',{teacher_id:Number(select.value)||null});await reloadStudents();await refresh();}
                catch(error){select.value=before||'';status.textContent=error.message;}
                finally{select.disabled=false;}
            });label.appendChild(select);return label;
        }
        async function refresh(){
            teachers=(await window.apiFetch('/api/admin/teachers')).teachers;ready=true;list.replaceChildren();
            if(!teachers.length)list.textContent='Brak nauczycieli.';
            teachers.forEach(t=>{
                const section=document.createElement('section'),head=document.createElement('div'),name=document.createElement('strong'),meta=document.createElement('span'),actions=document.createElement('div');
                section.className='teacher-entry';head.className='teacher-heading';actions.className='teacher-actions';
                name.textContent=t.display_name;meta.textContent=`${t.email} · ${t.is_active?'Aktywny':'Zablokowany'} · ${t.students.length} ${t.students.length===1?'uczeń':'uczniów'}`;
                head.append(name,meta);section.appendChild(head);
                const students=document.createElement('div');students.className='teacher-students';
                t.students.forEach(student=>{const row=document.createElement('div'),title=document.createElement('span');row.dataset.studentId=student.id;title.textContent=student.display_name;row.append(title,assignment(student));students.appendChild(row);});
                if(!t.students.length)students.textContent='Brak przypisanych uczniów.';
                actions.append(button(t.is_active?'Blokuj':'Aktywuj',async()=>{await command(`/api/admin/teachers/${t.id}`,'PATCH',{is_active:!t.is_active});await refresh();}),
                    button('Nowe hasło',async()=>{const password=window.prompt('Nowe hasło (co najmniej 8 znaków)');if(password){await command(`/api/admin/teachers/${t.id}`,'PATCH',{password});status.textContent='Hasło zmienione.';}}),
                    button('Usuń',async()=>{if(window.confirm(`Usunąć konto ${t.display_name}? Konta uczniów i ich tablice pozostaną.`)){await command(`/api/admin/teachers/${t.id}`,'DELETE');await reloadStudents();await refresh();}},true));
                section.append(students,actions);list.appendChild(section);
            });
        }
        form.addEventListener('submit',async event=>{
            event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
            try{
                const data=Object.fromEntries(new FormData(form)),result=await command('/api/admin/teachers','POST',data);
                status.textContent=`Login: ${result.teacher.email} · Hasło: ${result.temporary_password}`;form.reset();await refresh();
            }catch(error){status.textContent=error.message;}finally{submit.disabled=false;}
        });
        return {refresh,assignment};
    }};
})();
