const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
class Element{
    constructor(tag='div'){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.listeners={};this.textContent='';this.disabled=false;this.checked=false;this.value='';this.classList={add(){},remove(){}};}
    append(...children){this.children.push(...children);}
    appendChild(child){this.append(child);}
    replaceChildren(...children){this.children=children;}
    addEventListener(name,callback){this.listeners[name]=callback;}
    setAttribute(name,value){this.attributes[name]=value;}
    querySelector(){return new Element('button');}
    reset(){}
}
const find=(root,predicate)=>[...(predicate(root)?[root]:[]),...root.children.flatMap(child=>find(child,predicate))];
async function setup({fail=false,password='saved-password',confirm=true}={}){
    const elements=Object.fromEntries(['teacherList','teacherStatus','teacherForm','copyTeacherCredentials','teacherLoginPage','teacherCredentials','teacherCredentialsTitle','teacherCredentialsLogin','teacherCredentialsPassword'].map(id=>[id,new Element()])),calls=[],copies=[],confirmations=[];
    elements.teacherLoginPage.href='https://deltasigma.pl/login.html';
    const students=[{id:8,role:'student',display_name:'Zofia Nowak',email:'zofia.n',level:'matura_podstawowa',teacher_ids:[1,2]},
        {id:9,role:'student',display_name:'Anna Kowalska',email:'anna.k',level:'egzamin_osmoklasisty',teacher_ids:[]},
        {id:10,role:'student',display_name:'Adam Nowak',email:'adam.n',level:'matura_podstawowa',teacher_ids:[2]}];
    const teachers=[{id:1,role:'admin',display_name:'Karol Musioł',email:'owner',is_active:true,students:[students[0]]},
        {id:2,role:'teacher',display_name:'Nauczyciel B',email:'teacher_b',is_active:true,students:[students[0],students[2]]},
        {id:3,role:'teacher',display_name:'Nauczyciel C',is_active:false,students:[]}];
    let reloaded=0;
    const window={confirm:message=>{confirmations.push(message);return confirm;},apiFetch:async(route,options)=>{
        if(!options&&route==='/api/admin/teachers')return {teachers};
        calls.push({route,...options});if(fail)throw new Error('Brak połączenia');
        return {teacher:teachers[1],password,temporary_password:'new-password'};
    }};
    vm.runInNewContext(fs.readFileSync('static/admin-teachers.js','utf8'),{window,navigator:{clipboard:{writeText:async text=>copies.push(text)}},document:{getElementById:id=>elements[id],createElement:tag=>new Element(tag)},Set,Map,Number,String});
    const panel=window.DSTeachers.create({reloadStudents:async()=>{reloaded++;},getStudents:()=>[...students,teachers[1]]});await panel.refresh();
    const entries=elements.teacherList.children,entry=entries[1],action=key=>find(entry,item=>item.dataset.action===key)[0];
    return {entry,entries,action,calls,copies,confirmations,elements,reloaded:()=>reloaded,panel};
}
test('teacher entries group students by level and alphabetically, without teacher-to-teacher controls',async()=>{
    const app=await setup();const rows=find(app.entry,item=>item.className==='teacher-student-row');
    assert.deepEqual(rows.map(row=>row.dataset.studentId),[10,8]);
    assert.equal(find(app.entry,item=>item.className==='teacher-assignment').length,0);
    assert.equal(find(app.entries[0],item=>item.dataset.action==='delete-teacher').length,0);
    assert.ok(app.action('copy-credentials'));assert.ok(app.action('delete-teacher'));
});
test('assignment searches students only and sends one additive selection without overwriting existing teachers',async()=>{
    const app=await setup(),search=find(app.entry,item=>item.type==='search')[0],inputs=find(app.entry,item=>item.type==='checkbox');
    assert.deepEqual(inputs.map(input=>input.value),['9']);inputs[0].checked=true;inputs[0].listeners.change();
    search.value='brak';search.listeners.input();assert.equal(find(app.entry,item=>item.className==='teacher-choice')[0].hidden,true);
    search.value='Anna';search.listeners.input();assert.equal(find(app.entry,item=>item.className==='teacher-choice')[0].hidden,false);
    const form=find(app.entry,item=>item.className==='teacher-add-student')[0];await form.listeners.submit({preventDefault(){}});
    assert.equal(app.calls[0].route,'/api/admin/teachers/2/students');assert.equal(app.calls[0].method,'POST');
    assert.deepEqual(JSON.parse(app.calls[0].body),{student_ids:[9]});assert.equal(app.reloaded(),1);
});
test('unassignment is scoped to this teacher and never replaces the other assignments',async()=>{
    const app=await setup();await app.action('unassign').listeners.click();
    assert.equal(app.calls[0].route,'/api/admin/teachers/2/students/10');assert.equal(app.calls[0].method,'DELETE');assert.equal(app.reloaded(),1);
    assert.match(app.confirmations[0],/tablice ucznia pozostaną/);
});
test('saved login credentials can be copied without resetting a password',async()=>{
    const app=await setup();await app.action('copy-credentials').listeners.click();
    assert.equal(app.calls.length,1);assert.equal(app.calls[0].route,'/api/admin/teachers/2/credentials');
    assert.match(app.copies[0],/Login: teacher_b\nHasło: saved-password/);assert.match(app.copies[0],/https:\/\/deltasigma.pl\/login.html/);assert.equal(app.confirmations.length,0);
});
test('an old unstored password is reset only after explicit confirmation',async()=>{
    const cancelled=await setup({password:null,confirm:false});await cancelled.action('copy-credentials').listeners.click();
    assert.equal(cancelled.calls.length,1);assert.equal(cancelled.copies.length,0);
    const accepted=await setup({password:null});await accepted.action('copy-credentials').listeners.click();
    assert.equal(accepted.calls[1].route,'/api/admin/teachers/2/password');assert.match(accepted.copies[0],/new-password/);
});
test('teacher deletion requires confirmation and explains that students and boards are retained',async()=>{
    const app=await setup();await app.action('delete-teacher').listeners.click();
    assert.match(app.confirmations[0],/Konta uczniów i ich tablice pozostaną/);assert.equal(app.calls[0].method,'DELETE');assert.equal(app.calls[0].route,'/api/admin/teachers/2');
    const cancelled=await setup({confirm:false});await cancelled.action('delete-teacher').listeners.click();assert.equal(cancelled.calls.length,0);
});
test('failed actions keep the controls usable and show an error next to the correct teacher',async()=>{
    const app=await setup({fail:true});await app.action('unassign').listeners.click();
    assert.equal(app.action('unassign').disabled,false);assert.equal(find(app.entry,item=>item.className==='teacher-feedback')[0].textContent,'Brak połączenia');assert.equal(app.reloaded(),0);
});
