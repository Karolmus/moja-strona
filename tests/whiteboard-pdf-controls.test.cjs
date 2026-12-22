const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8');
test('PDF controls stay visually stable while drawing and saving, including queued saves',()=>{
    const elements=new Map(),changes=[];
    const element=id=>{
        if(!elements.has(id))elements.set(id,{dataset:{},attrs:{},_disabled:false,
            get disabled(){return this._disabled;},set disabled(value){this._disabled=value;changes.push(id);},
            getAttribute(key){return this.attrs[key];},setAttribute(key,value){this.attrs[key]=value;}});
        return elements.get(id);
    };
    const ctx={$:element,isTeacher:true,ownerId:1,students:[],boardId:'test',switchingStudent:false,creatingBoard:false,online:true,connectionErrorShown:false,
        undo:[],redo:[],selected:null,optimistic:new Map(),copyingStudentLink:false,roomPicker:null,stopped:false,exporting:false,restoringGeneration:-1,generation:1,
        dirty:()=>ctx.pending,updateSummonButton(){},gesture:null,pending:false,personalBoard:false};
    vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('    function status('),source.indexOf('\n    async function request(')),ctx);
    ctx.status();changes.length=0;
    for(let i=0;i<5;i++){
        ctx.pending=true;ctx.gesture={type:'draw'};ctx.status();assert.equal(element('boardApp').dataset.pending,'true');
        ctx.gesture=null;ctx.status();ctx.pending=false;ctx.status();
    }
    assert.ok(!changes.includes('insertDocument'));assert.ok(!changes.includes('exportPdf'));
    assert.equal(element('exportPdf').disabled,false);assert.equal(element('exportPdf').attrs['aria-busy'],'false');
    ctx.exporting=true;ctx.status();assert.equal(element('exportPdf').disabled,false);assert.equal(element('exportPdf').attrs['aria-busy'],'true');
});
