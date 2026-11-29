(function(){
    'use strict';
    window.DSTeachers={create({reloadStudents}){
        let teachers=[],ready=false,defaultTeacher=null,credentialsText='';
        const list=document.getElementById('teacherList'),status=document.getElementById('teacherStatus'),form=document.getElementById('teacherForm');
        const selector=document.getElementById('studentTeacher');
        const command=async(path,method,body)=>window.apiFetch(path,{method,body:body?JSON.stringify(body):undefined});
        const button=(title,action,danger=false)=>{
            const el=document.createElement('button');el.type='button';el.className=danger?'btn danger':'btn secondary';el.textContent=title;
            el.addEventListener('click',async()=>{el.disabled=true;try{await action();}catch(error){status.textContent=error.message;}finally{el.disabled=false;}});return el;
        };
        function credentials(result,title){
            document.getElementById('teacherCredentialsTitle').textContent=title;
            document.getElementById('teacherCredentialsLogin').textContent=result.teacher.email;
            document.getElementById('teacherCredentialsPassword').textContent=result.temporary_password;
            document.getElementById('teacherCredentials').classList.add('active');
            credentialsText=`Login: ${result.teacher.email}\nHasło: ${result.temporary_password}`;status.textContent='';
        }
        function resetSelection(){selector.value=String(defaultTeacher||'');}
        function assignment(student){
            const field=document.createElement('fieldset'),legend=document.createElement('legend'),choices=document.createElement('div'),message=document.createElement('span');
            field.className='teacher-assignment';legend.textContent='Nauczyciele';choices.className='teacher-assignment-options';message.className='teacher-assignment-status';message.setAttribute('role','status');
            field.setAttribute('aria-label',`Nauczyciele: ${student.display_name}`);field.disabled=!ready;
            const selected=new Set(student.teacher_ids||[student.teacher_id].filter(Boolean)),inputs=[];
            teachers.forEach(t=>{
                const label=document.createElement('label'),input=document.createElement('input'),name=document.createElement('span');
                input.type='checkbox';input.value=String(t.id);input.checked=selected.has(t.id);input.disabled=!t.is_active&&!input.checked;name.textContent=t.display_name;
                input.addEventListener('change',async()=>{
                    const ids=inputs.filter(item=>item.checked).map(item=>Number(item.value));field.disabled=true;message.textContent='';
                    try{
                        const result=await command(`/api/admin/students/${student.id}`,'PATCH',{teacher_ids:ids});
                        selected.clear();(result.student.teacher_ids||ids).forEach(key=>selected.add(key));
                        await reloadStudents();await refresh();
                    }
                    catch(error){inputs.forEach(item=>{item.checked=selected.has(Number(item.value));});message.textContent=error.message;}
                    finally{field.disabled=!ready;}
                });inputs.push(input);label.append(input,name);choices.appendChild(label);
            });
            field.append(legend,choices,message);return field;
        }
        async function refresh(){
            const data=await window.apiFetch('/api/admin/teachers'),chosen=selector.value;
            teachers=data.teachers;defaultTeacher=data.default_teacher_id;ready=true;list.replaceChildren();
            selector.replaceChildren();teachers.filter(t=>t.is_active).forEach(t=>selector.add(new Option(t.display_name,t.id)));
            selector.value=teachers.some(t=>String(t.id)===chosen&&t.is_active)?chosen:String(defaultTeacher||'');
            selector.disabled=false;document.getElementById('studentTeacherField').hidden=false;
            if(!teachers.length)list.textContent='Brak nauczycieli.';
            teachers.forEach(t=>{
                const section=document.createElement('section'),head=document.createElement('div'),name=document.createElement('strong'),meta=document.createElement('span'),actions=document.createElement('div');
                section.className='teacher-entry';head.className='teacher-heading';actions.className='teacher-actions';
                name.textContent=t.display_name;meta.textContent=`${t.email} · ${t.role==='admin'?'Administrator':t.is_active?'Aktywny':'Zablokowany'} · ${t.students.length} ${t.students.length===1?'uczeń':'uczniów'}`;
                head.append(name,meta);section.appendChild(head);
                const students=document.createElement('div');students.className='teacher-students';
                t.students.forEach(student=>{const row=document.createElement('div'),title=document.createElement('span');row.dataset.studentId=student.id;title.textContent=student.display_name;row.append(title,assignment(student));students.appendChild(row);});
                if(!t.students.length)students.textContent='Brak przypisanych uczniów.';
                if(t.role!=='admin')actions.append(button(t.is_active?'Blokuj':'Aktywuj',async()=>{await command(`/api/admin/teachers/${t.id}`,'PATCH',{is_active:!t.is_active});await refresh();}),
                    button('Nowe hasło',async()=>{if(window.confirm(`Wygenerować nowe hasło dla ${t.display_name}?`))credentials(await command(`/api/admin/teachers/${t.id}/password`,'POST',{}),'Nowe hasło nauczyciela');}),
                    button('Usuń',async()=>{if(window.confirm(`Usunąć konto ${t.display_name}? Konta uczniów i ich tablice pozostaną.`)){await command(`/api/admin/teachers/${t.id}`,'DELETE');await reloadStudents();await refresh();}},true));
                section.append(students,actions);list.appendChild(section);
            });
        }
        form.addEventListener('submit',async event=>{
            event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
            try{
                const data=Object.fromEntries(new FormData(form)),result=await command('/api/admin/teachers','POST',data);
                credentials(result,'Utworzono konto nauczyciela');form.reset();await refresh();
            }catch(error){status.textContent=error.message;}finally{submit.disabled=false;}
        });
        document.getElementById('copyTeacherCredentials').addEventListener('click',async()=>{
            if(!credentialsText)return;
            try{await navigator.clipboard.writeText(credentialsText);status.textContent='Skopiowano dane.';}
            catch(_error){status.textContent='Nie udało się skopiować danych.';}
        });
        return {refresh,assignment,resetSelection};
    }};
})();
