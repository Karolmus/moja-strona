const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
class Element{
    constructor(tag='div'){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.listeners={};this.textContent='';this.disabled=false;this.checked=false;this.value='';this.classList={add(){}};}
    append(...children){this.children.push(...children);}
    appendChild(child){this.append(child);}
    replaceChildren(...children){this.children=children;}
    addEventListener(name,callback){this.listeners[name]=callback;}
    setAttribute(name,value){this.attributes[name]=value;}
    add(option){this.appendChild(option);}
    querySelector(){return new Element('button');}
    reset(){}
}
async function setup(fail=false){
    const elements=Object.fromEntries(['teacherList','teacherStatus','teacherForm','studentTeacher','studentTeacherField','copyTeacherCredentials','teacherCredentials','teacherCredentialsTitle','teacherCredentialsLogin','teacherCredentialsPassword'].map(id=>[id,new Element()])),calls=[];
    const teachers=[{id:1,role:'admin',display_name:'Karol Musioł',is_active:true,students:[]},{id:2,role:'teacher',display_name:'Nauczyciel B',is_active:true,students:[]},{id:3,role:'teacher',display_name:'Nauczyciel C',is_active:false,students:[]}];
    let reloaded=0;
    const window={apiFetch:async(route,options)=>{
        if(!options)return {teachers,default_teacher_id:1};
        calls.push({route,...options});if(fail)throw new Error('Brak połączenia');
        return {student:{teacher_ids:JSON.parse(options.body).teacher_ids}};
    }};
    vm.runInNewContext(fs.readFileSync('static/admin-teachers.js','utf8'),{window,document:{getElementById:id=>elements[id],createElement:tag=>new Element(tag)},Option:function(text,value){this.textContent=text;this.value=String(value);},Set,Number,String});
    const panel=window.DSTeachers.create({reloadStudents:async()=>{reloaded++;},getStudents:()=>[{id:9,display_name:'Nowy uczeń'}]});await panel.refresh();
    const field=panel.assignment({id:8,display_name:'Uczeń',teacher_id:1,teacher_ids:[1,2]});
    const inputs=field.children[1].children.map(label=>label.children[0]);
    return {field,inputs,calls,panel,elements,reloaded:()=>reloaded};
}
test('admin can keep two teachers checked and remove either without dropping the other assignment',async()=>{
    const app=await setup();assert.deepEqual(app.inputs.map(input=>input.checked),[true,true,false]);
    assert.equal(app.inputs[2].disabled,true);app.inputs[0].checked=false;await app.inputs[0].listeners.change();
    assert.deepEqual(JSON.parse(app.calls[0].body),{teacher_ids:[2]});assert.equal(app.calls[0].method,'PATCH');assert.equal(app.reloaded(),1);
    app.inputs[1].checked=false;await app.inputs[1].listeners.change();assert.deepEqual(JSON.parse(app.calls[1].body),{teacher_ids:[]});
});
test('assignment is available on teacher entries, not the student form, and the administrator cannot be deleted or blocked',async()=>{
    const app=await setup();assert.equal(app.elements.teacherList.children[0].children[3].className,'teacher-add-student');
    const adminActions=app.elements.teacherList.children[0].children[2];assert.equal(adminActions.children.length,0);
    const html=fs.readFileSync('admin.html','utf8'),form=html.slice(html.indexOf('<form id="teacherForm"'),html.indexOf('</form>',html.indexOf('<form id="teacherForm"')));
    assert.doesNotMatch(html,/id="studentTeacher"/);assert.doesNotMatch(html,/account.appendChild\(teacherPanel.assignment/);
    assert.doesNotMatch(form,/name="password"/);assert.match(html,/id="teacherCredentialsPassword"/);assert.match(html,/id="copyTeacherCredentials"/);
});
test('failed assignment changes restore all checkboxes and give a local error without removing existing teachers',async()=>{
    const app=await setup(true);app.inputs[0].checked=false;await app.inputs[0].listeners.change();
    assert.deepEqual(app.inputs.map(input=>input.checked),[true,true,false]);assert.equal(app.field.disabled,false);
    assert.equal(app.field.children[2].textContent,'Brak połączenia');assert.equal(app.field.children[2].attributes.role,'status');assert.equal(app.reloaded(),0);
});
test('the add-student control on each teacher uses the additive assignment endpoint',async()=>{
    const app=await setup(),form=app.elements.teacherList.children[1].children[3];
    const select=form.children[0];select.value='9';await form.listeners.submit({preventDefault(){}});
    assert.equal(app.calls[0].route,'/api/admin/teachers/2/students');assert.equal(app.calls[0].method,'POST');
    assert.deepEqual(JSON.parse(app.calls[0].body),{student_id:9});assert.equal(app.reloaded(),1);
});
