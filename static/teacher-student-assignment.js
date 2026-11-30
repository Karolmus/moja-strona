(function(){
    'use strict';
    window.DSTeacherAssignment={bind({reloadStudents}){
        const $=id=>document.getElementById(id),panel=$('teacherAssignPanel'),select=$('unassignedStudent'),submit=$('claimStudentButton'),status=$('claimStudentStatus');
        let version=0,loading=false;
        panel.hidden=false;
        async function load(){
            const current=++version;loading=true;submit.disabled=true;select.disabled=true;status.textContent='Wczytywanie...';
            try{
                const data=await window.apiFetch('/api/teacher/unassigned-students');if(current!==version)return;
                select.replaceChildren(new Option('Wybierz ucznia',''));
                data.students.forEach(student=>select.add(new Option(student.display_name,String(student.id))));
                status.textContent=data.students.length?'':'Brak uczniów bez przypisania.';
                select.disabled=!data.students.length;submit.disabled=!data.students.length;
            }catch(error){if(current===version)status.textContent=error.message;}
            finally{if(current===version)loading=false;}
        }
        panel.addEventListener('toggle',()=>{if(panel.open)void load();});
        $('refreshUnassignedStudents').addEventListener('click',()=>void load());
        $('claimStudentForm').addEventListener('submit',async event=>{
            event.preventDefault();if(loading||!select.value)return;submit.disabled=true;select.disabled=true;status.textContent='';
            try{
                await window.apiFetch(`/api/teacher/students/${encodeURIComponent(select.value)}/assign`,{method:'POST',body:'{}'});
                await reloadStudents();await load();status.textContent='Przypisano ucznia.';
            }catch(error){await load();status.textContent=error.message;}
        });
        return {load};
    }};
})();
