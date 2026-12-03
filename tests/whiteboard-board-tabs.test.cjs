const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const pickerSource=fs.readFileSync('static/whiteboard-room-picker.js','utf8'),source=fs.readFileSync('static/whiteboard.js','utf8');
const context={window:{},Intl,Date};vm.createContext(context);vm.runInContext(pickerSource,context);
const recent=context.window.DSWhiteboardRoomPicker.recentRooms;
const boards=Array.from({length:7},(_,index)=>({id:String(index+1),title:'Tablica '+(index+1),created_at:`2026-11-${String(index+1).padStart(2,'0')}T10:00:00Z`}));
const ids=values=>Array.from(values,value=>value.id);
test('tabs contain the current board and four latest others, newest first without mutating input',()=>{
    assert.deepEqual(ids(recent(boards,'7')),['7','6','5','4','3']);
    assert.deepEqual(ids(recent(boards,'1')),['7','6','5','4','1']);
    assert.deepEqual(ids(boards),['1','2','3','4','5','6','7']);
    assert.deepEqual(ids(recent(boards.slice(0,2),'1')),['2','1']);assert.deepEqual(ids(recent([],'unknown')),[]);
});
test('today highlighting follows Warsaw dates, including dates close to UTC midnight',()=>{
    const today=context.window.DSWhiteboardRoomPicker.isToday,now=new Date('2026-11-30T22:50:00Z');
    assert.equal(today('2026-11-29T23:30:00Z',now),true);assert.equal(today('2026-11-30T23:30:00Z',now),false);
    assert.match(pickerSource,/item.dataset.today=String\(today\)/);assert.match(source,/roomPicker\?\.rooms\(rooms,boardId,ownerId\)/);
});
test('selecting another recent tab retains browser-like tab order and older boards remain in the full menu',()=>{
    assert.deepEqual(ids(recent(boards,'7')),ids(recent(boards,'5')));
    assert.match(pickerSource,/for\(const room of values\)/);assert.match(pickerSource,/tabsSignature/);
    assert.match(pickerSource,/add.dataset.newStudentBoard=student.id/);assert.match(pickerSource,/options.quickNew\(Number\(add.dataset.newStudentBoard\)\)/);
    assert.match(source,/#studentList,#boardTabs/);
});
function quickCreate(overrides={}){
    const calls=[],oldRooms=[{id:'old',owner_id:1}],ctx={
        isTeacher:true,switchingStudent:false,students:[{id:1},{id:2}],ownerId:1,boardId:'old',rooms:oldRooms,Intl,
        Date:class extends Date{constructor(){super('2026-11-30T10:00:00Z');}},dirty:()=>false,
        status:()=>calls.push(['busy',ctx.switchingStudent]),toast:message=>calls.push(['toast',message]),
        roomPicker:{close:()=>{},rooms:(...args)=>calls.push(['restore',...args])},
        request:async(path,options)=>{calls.push(['post',path,JSON.parse(options.body)]);return {board:{id:'new'}};},
        refreshRooms:async()=>{calls.push(['rooms',ctx.ownerId]);ctx.rooms=[{id:'new'}];},
        loadBoard:async id=>{calls.push(['open',id]);ctx.boardId=id;},...overrides
    };
    vm.createContext(ctx);const start=source.indexOf('    async function newStudentBoard('),end=source.indexOf('\n    function renderLibrary',start);
    vm.runInContext(source.slice(start,end),ctx);return {ctx,calls,oldRooms};
}
test('quick creation targets the clicked student, uses the Warsaw date and opens the new board',async()=>{
    const {ctx,calls}=quickCreate();await ctx.newStudentBoard(2);
    assert.deepEqual(calls.find(call=>call[0]==='post'),['post','/api/boards',{owner_id:2,title:'Zajęcia 30.11.2026'}]);
    assert.ok(calls.some(call=>call[0]==='rooms'&&call[1]===2));assert.equal(ctx.boardId,'new');assert.equal(ctx.ownerId,2);assert.equal(ctx.switchingStudent,false);
});
test('quick creation never discards pending work or accepts an unassigned student or a student account',async()=>{
    for(const [changes,student] of [[{dirty:()=>true},2],[{},99],[{isTeacher:false},2]]){
        const {ctx,calls}=quickCreate(changes);await ctx.newStudentBoard(student);
        assert.equal(calls.filter(call=>call[0]==='post').length,0);assert.equal(ctx.boardId,'old');assert.equal(ctx.ownerId,1);
    }
});
test('repeated quick clicks create only one board while the first request is pending',async()=>{
    let release,count=0;const {ctx}=quickCreate({request:()=>{count++;return new Promise(resolve=>{release=resolve;});}});
    const first=ctx.newStudentBoard(2);assert.equal(ctx.switchingStudent,true);await ctx.newStudentBoard(1);assert.equal(count,1);
    release({board:{id:'new'}});await first;assert.equal(ctx.switchingStudent,false);assert.equal(ctx.ownerId,2);
});
test('failed creation keeps the current student, board and available tabs unchanged',async()=>{
    const {ctx,calls,oldRooms}=quickCreate({request:async()=>{throw new Error('Brak połączenia.');}});await ctx.newStudentBoard(2);
    assert.equal(ctx.ownerId,1);assert.equal(ctx.boardId,'old');assert.equal(ctx.rooms,oldRooms);assert.equal(ctx.switchingStudent,false);
    assert.ok(calls.some(call=>call[0]==='toast'&&call[1]==='Brak połączenia.'));
});
test('lesson tabs edit the topic inline by double click or F2, only for teachers',()=>{
    for(const allowed of [true,false]){
        const elements=new Map();
        const node=()=>({hidden:false,handlers:{},dataset:{},children:[],addEventListener(key,handler){this.handlers[key]=handler;},setAttribute(){},appendChild(item){this.children.push(item);item.parentElement=this;},remove(){this.parentElement.children=this.parentElement.children.filter(item=>item!==this);},focus(){},select(){},scrollIntoView(){}});
        const wrapper=node(),tab={...node(),dataset:{boardTab:'older-board'},disabled:false,children:[{textContent:'Older topic'}],parentElement:wrapper};
        const element=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};
        element('boardTabs').querySelectorAll=()=>[tab];
        const ctx={window:{},Intl,Date,document:{getElementById:element,createElement:node,addEventListener(){}}};
        vm.createContext(ctx);vm.runInContext(pickerSource,ctx);
        ctx.window.DSWhiteboardRoomPicker.bind({canRename:()=>allowed});
        const event={target:{closest:selector=>selector==='[data-board-tab]'?tab:null},preventDefault(){},stopPropagation(){}};
        element('boardTabs').handlers.dblclick(event);
        assert.equal(wrapper.children.length,allowed?1:0);
        if(allowed){assert.equal(wrapper.children[0].children[0].value,'Older topic');wrapper.children[0].handlers.keydown({...event,key:'Escape'});}
        element('boardTabs').handlers.keydown({...event,key:'F2'});
        assert.equal(wrapper.children.length,allowed?1:0);
        if(allowed)wrapper.children[0].handlers.keydown({...event,key:'Escape'});
        tab.disabled=true;element('boardTabs').handlers.dblclick(event);assert.equal(wrapper.children.length,0);
    }
});
function topicSave(overrides={}){
    const calls=[],fields={currentBoardTitle:{textContent:'Current topic'}},ctx={isTeacher:true,ownerId:1,boardId:'current',rooms:[{id:'current',title:'Current topic'},{id:'older',title:'Older topic'}],
        request:async(path,options)=>{calls.push([path,options.method,JSON.parse(options.body)]);return {board:{title:'New topic'}};},
        roomPicker:{rooms:()=>calls.push(['render'])},$:id=>fields[id],...overrides};
    const start=source.indexOf('    async function saveBoardTopic('),end=source.indexOf('\n    async function openLibraryBoard',start);
    vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);return {ctx,calls,fields};
}
test('inline topic save updates the exact board without altering another open lesson',async()=>{
    const {ctx,calls,fields}=topicSave();await ctx.saveBoardTopic('older','New topic');
    assert.deepEqual(calls[0],['/api/boards/older/info','PATCH',{title:'New topic'}]);
    assert.equal(ctx.rooms[1].title,'New topic');assert.equal(fields.currentBoardTitle.textContent,'Current topic');
    await ctx.saveBoardTopic('current','New topic');assert.equal(fields.currentBoardTitle.textContent,'New topic');
    assert.doesNotMatch(source,/editingBoardTitle/);
});
test('inline topic save rejects students and unknown boards and does not overwrite a changed owner',async()=>{
    for(const [changes,key] of [[{isTeacher:false},'older'],[{},'unknown']]){
        const {ctx,calls}=topicSave(changes);await assert.rejects(ctx.saveBoardTopic(key,'New topic'));assert.equal(calls.length,0);
    }
    let release;const {ctx,calls}=topicSave({request:()=>new Promise(resolve=>{release=resolve;})});
    const saving=ctx.saveBoardTopic('older','New topic');ctx.ownerId=2;ctx.rooms=[{id:'other-student',title:'Other student topic'}];
    release({board:{title:'New topic'}});await saving;assert.equal(ctx.rooms[0].title,'Other student topic');assert.equal(calls.length,0);
});
