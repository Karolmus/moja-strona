(function(){
    'use strict';
    window.DSTeachers={create({reloadStudents,getStudents=()=>[]}){
        let teachers=[],credentialsText='',credentialsTeacherId=null,requestId=0;
        const expanded=new Map();
        const list=document.getElementById('teacherList'),status=document.getElementById('teacherStatus'),form=document.getElementById('teacherForm');
        const levels=[['egzamin_osmoklasisty','Egzamin ósmoklasisty'],['matura_podstawowa','Matura podstawowa'],['matura_rozszerzona','Matura rozszerzona']];
        const shortLevels={egzamin_osmoklasisty:'EO',matura_podstawowa:'MP',matura_rozszerzona:'MR'};
        const command=(path,method,body)=>window.apiFetch(path,{method,body:body?JSON.stringify(body):undefined});
        const element=(tag,className,text)=>{
            const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;
        };
        const sorted=students=>[...students].sort((a,b)=>studentName(a).localeCompare(studentName(b),'pl')||a.id-b.id);
        const testAccount=student=>/^test-(eo|mp|mr)-(domowe|pelny)$/.exec(String(student.email||'').trim().toLowerCase());
        function studentName(student){
            const match=testAccount(student);
            if(!match)return student.display_name||student.email;
            const level={eo:'egzamin_osmoklasisty',mp:'matura_podstawowa',mr:'matura_rozszerzona'}[match[1]];
            return `${levels.find(item=>item[0]===level)[1]} - ${match[2]==='pelny'?'pełny':'tylko praca domowa'}`;
        }
        const teacherIds=student=>student.teacher_ids||[student.teacher_id].filter(Boolean);
        const teacherNames=(student,except)=>teacherIds(student).filter(id=>id!==except).map(id=>teachers.find(t=>t.id===id)?.display_name).filter(Boolean).join(', ');
        function button(title,action,feedback,{danger=false,key=''}={}){
            const el=element('button',danger?'btn danger':'btn secondary',title);el.type='button';el.dataset.action=key;
            el.addEventListener('click',async()=>{
                el.disabled=true;feedback.textContent='';
                try{await action(el);}catch(error){feedback.textContent=error.message||'Nie udało się wykonać operacji.';}
                finally{el.disabled=false;}
            });return el;
        }
        function credentials(result,title){
            credentialsTeacherId=result.teacher.id;
            document.getElementById('teacherCredentialsTitle').textContent=title;
            document.getElementById('teacherCredentialsLogin').textContent=result.teacher.email;
            document.getElementById('teacherCredentialsPassword').textContent=result.temporary_password;
            document.getElementById('teacherCredentials').classList.add('active');
            credentialsText=`Login: ${result.teacher.email}\nHasło: ${result.temporary_password}\nLogowanie: ${document.getElementById('teacherLoginPage').href}`;
            status.textContent='';
        }
        async function copyCredentials(teacher,feedback){
            const result=await window.apiFetch(`/api/admin/teachers/${teacher.id}/credentials`);
            let password=result.password;
            if(!password){
                if(!window.confirm(`Hasło konta ${teacher.display_name} nie było zapisane. Wygenerować nowe hasło i skopiować dane logowania? Dotychczasowe hasło przestanie działać.`))return;
                password=(await command(`/api/admin/teachers/${teacher.id}/password`,'POST',{})).temporary_password;
            }
            credentials({teacher:result.teacher,temporary_password:password},`Dane logowania: ${teacher.display_name}`);
            try{await navigator.clipboard.writeText(credentialsText);feedback.textContent='Skopiowano dane logowania.';}
            catch(_error){feedback.textContent='Dane są poniżej listy. Użyj przycisku „Kopiuj dane”.';}
        }
        async function reload(){await reloadStudents();await refresh();}
        function studentRow(student,teacher,feedback){
            const row=element('li','teacher-student-row'),info=element('div','teacher-student-info');row.dataset.studentId=student.id;
            info.appendChild(element('strong','',studentName(student)));
            const meta=[student.email];
            if(student.learning_mode==='school')meta.push('Przygotowanie szkolne');
            if(student.is_active===false||student.is_active===0)meta.push('Konto zablokowane');
            info.appendChild(element('span','teacher-student-meta',meta.filter(Boolean).join(' · ')));
            const others=teacherNames(student,teacher.id);
            if(others)info.appendChild(element('span','teacher-student-meta',`Także: ${others}`));
            const remove=button('Odepnij',async()=>{
                if(!window.confirm(`Odpiąć ucznia ${studentName(student)} od ${teacher.display_name}? Konto i tablice ucznia pozostaną.${others?'':' Uczeń pozostanie bez przypisanego nauczyciela.'}`))return;
                await command(`/api/admin/teachers/${teacher.id}/students/${student.id}`,'DELETE');await reload();
            },feedback,{key:'unassign'});
            remove.setAttribute('aria-label',`Odepnij ucznia ${studentName(student)} od ${teacher.display_name}`);
            row.append(info,remove);return row;
        }
        function studentList(teacher,feedback){
            const details=element('details','teacher-students'),summary=element('summary','',`Uczniowie (${teacher.students.length})`);
            details.open=expanded.get(teacher.id)!==false;
            details.addEventListener('toggle',()=>expanded.set(teacher.id,details.open));details.appendChild(summary);
            const groups=[...levels,['other','Pozostali'],['test','Konta testowe']];
            for(const [key,label] of groups){
                const students=sorted(teacher.students.filter(student=>key==='test'?testAccount(student):!testAccount(student)&&(key==='other'?!shortLevels[student.level]:student.level===key)));
                if(!students.length)continue;
                const group=element('section','teacher-student-group');group.dataset.level=key;
                const heading=element('h4','',label),count=element('span','',String(students.length)),rows=element('ul');heading.appendChild(count);
                for(const student of students)rows.appendChild(studentRow(student,teacher,feedback));
                group.append(heading,rows);details.appendChild(group);
            }
            if(!teacher.students.length)details.appendChild(element('p','teacher-empty','Brak przypisanych uczniów.'));
            return details;
        }
        function assignment(teacher){
            const details=element('details','teacher-assignment-panel');
            details.appendChild(element('summary','',`Przypisz uczniów do: ${teacher.display_name}`));
            if(!teacher.is_active){details.appendChild(element('p','teacher-empty','Najpierw aktywuj konto nauczyciela.'));return details;}
            const assigned=new Set(teacher.students.map(student=>student.id));
            const available=sorted(getStudents().filter(student=>(!student.role||student.role==='student')&&!assigned.has(student.id)));
            if(!available.length){details.appendChild(element('p','teacher-empty','Brak pozostałych uczniów.'));return details;}
            const assignForm=element('form','teacher-add-student'),field=element('fieldset'),search=element('input','teacher-student-search');
            search.type='search';search.placeholder='Szukaj ucznia';search.setAttribute('aria-label',`Szukaj ucznia do przypisania: ${teacher.display_name}`);
            const choices=element('div','teacher-assignment-choices'),selected=new Set(),filterGroups=[];
            for(const [key,title] of [['free','Bez nauczyciela'],['assigned','Przypisani innym nauczycielom'],['test','Konta testowe']]){
                const candidates=available.filter(student=>key==='test'?testAccount(student):!testAccount(student)&&(key==='free'?!teacherIds(student).length:teacherIds(student).length));
                if(!candidates.length)continue;
                const group=element('section','teacher-choice-group');group.appendChild(element('h4','',title));const rows=[];
                for(const student of candidates){
                    const label=element('label','teacher-choice'),input=element('input'),info=element('span','teacher-choice-info');
                    input.type='checkbox';input.value=String(student.id);info.appendChild(element('strong','',studentName(student)));
                    const meta=[shortLevels[student.level],student.email,teacherNames(student)];
                    if(student.is_active===false||student.is_active===0)meta.push('Konto zablokowane');
                    info.appendChild(element('small','',meta.filter(Boolean).join(' · ')));
                    input.addEventListener('change',()=>{if(input.checked)selected.add(student.id);else selected.delete(student.id);updateSubmit();});
                    label.append(input,info);group.appendChild(label);rows.push({label,text:[studentName(student),...meta].join(' ').toLocaleLowerCase('pl')});
                }
                filterGroups.push({group,rows});choices.appendChild(group);
            }
            const empty=element('p','teacher-empty','Brak pasujących uczniów.');empty.hidden=true;
            const footer=element('div','teacher-assignment-footer'),submit=element('button','btn','Przypisz zaznaczonych (0)'),feedback=element('span','teacher-feedback');
            submit.type='submit';submit.disabled=true;feedback.setAttribute('role','status');footer.append(submit,feedback);
            function updateSubmit(){submit.disabled=!selected.size;submit.textContent=`Przypisz zaznaczonych (${selected.size})`;}
            search.addEventListener('input',()=>{
                const query=search.value.trim().toLocaleLowerCase('pl');let matches=0;
                for(const {group,rows} of filterGroups){
                    let count=0;for(const {label,text} of rows){label.hidden=!text.includes(query);if(!label.hidden)count++;}
                    group.hidden=!count;matches+=count;
                }
                empty.hidden=!!matches;
            });
            field.append(search,choices,empty,footer);assignForm.appendChild(field);details.appendChild(assignForm);
            assignForm.addEventListener('submit',async event=>{
                event.preventDefault();if(!selected.size||field.disabled)return;field.disabled=true;feedback.textContent='';
                try{await command(`/api/admin/teachers/${teacher.id}/students`,'POST',{student_ids:[...selected]});await reload();}
                catch(error){feedback.textContent=error.message;}
                finally{field.disabled=false;}
            });return details;
        }
        function teacherEntry(teacher){
            const section=element('section','teacher-entry'),head=element('div','teacher-heading'),identity=element('div','teacher-identity'),actions=element('div','teacher-actions');
            section.dataset.teacherId=teacher.id;
            const name=element('h3','',teacher.display_name),role=element('span','teacher-role',teacher.role==='admin'?'Administrator · nauczyciel':teacher.is_active?'Nauczyciel':'Konto zablokowane');
            identity.append(name,element('span','teacher-login',teacher.email));head.append(identity,role);section.appendChild(head);
            const feedback=element('p','teacher-feedback');feedback.setAttribute('role','status');
            if(teacher.role!=='admin'){
                actions.append(button('Kopiuj dane logowania',()=>copyCredentials(teacher,feedback),feedback,{key:'copy-credentials'}),
                    button('Nowe hasło',async()=>{
                        if(window.confirm(`Wygenerować nowe hasło dla ${teacher.display_name}? Dotychczasowe hasło przestanie działać.`))credentials(await command(`/api/admin/teachers/${teacher.id}/password`,'POST',{}),`Nowe hasło: ${teacher.display_name}`);
                    },feedback,{key:'reset-password'}),
                    button(teacher.is_active?'Blokuj':'Aktywuj',async()=>{await command(`/api/admin/teachers/${teacher.id}`,'PATCH',{is_active:!teacher.is_active});await refresh();},feedback,{key:'toggle-active'}),
                    button('Usuń nauczyciela',async()=>{
                        const unassigned=teacher.students.filter(student=>teacherIds(student).length===1).length;
                        if(!window.confirm(`Usunąć konto nauczyciela ${teacher.display_name}?\nKonta uczniów i ich tablice pozostaną. Bez nauczyciela pozostanie uczniów: ${unassigned}.`))return;
                        await command(`/api/admin/teachers/${teacher.id}`,'DELETE');
                        if(credentialsTeacherId===teacher.id){
                            credentialsText='';credentialsTeacherId=null;document.getElementById('teacherCredentials').classList.remove('active');
                            document.getElementById('teacherCredentialsPassword').textContent='';document.getElementById('teacherCredentialsLogin').textContent='';
                        }
                        await reload();
                    },feedback,{key:'delete-teacher',danger:true}));
            }
            section.append(actions,feedback,studentList(teacher,feedback),assignment(teacher));return section;
        }
        async function refresh(){
            const current=++requestId,data=await window.apiFetch('/api/admin/teachers');if(current!==requestId)return;
            teachers=data.teachers;list.replaceChildren();
            if(!teachers.length)list.textContent='Brak nauczycieli.';
            for(const teacher of teachers)list.appendChild(teacherEntry(teacher));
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
        return {refresh};
    }};
})();
