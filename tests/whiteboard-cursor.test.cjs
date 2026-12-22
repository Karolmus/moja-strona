const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('static/whiteboard.js','utf8');
const start=source.indexOf('    function updateToolCursor('),end=source.indexOf('\n    function setTool(',start);
function fixture(){
    const canvas={style:{},dataset:{}},pointer={hidden:false},ctx={boardId:'',tool:'pen',gesture:null,stage:{container:()=>canvas},$:()=>pointer};
    vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);return {ctx,canvas,pointer};
}
test('a visible native cursor is retained before student selection for every tool',()=>{
    const {ctx,canvas,pointer}=fixture();
    for(const tool of ['pen','erase','eraser','laser','hand','select','line','diagram:triangle']){
        ctx.tool=tool;pointer.hidden=false;ctx.updateToolCursor();assert.equal(canvas.style.cursor,'default');assert.equal(pointer.hidden,true);
    }
});
test('opening a board restores the correct cursor without changing the selected tool',()=>{
    const {ctx,canvas}=fixture();
    for(const [tool,cursor] of [['pen','none'],['erase','none'],['eraser','none'],['laser','none'],['hand','grab'],['select','default'],['line','crosshair']]){
        ctx.tool=tool;ctx.boardId='';ctx.updateToolCursor();assert.equal(canvas.style.cursor,'default');
        ctx.boardId='assigned-board';ctx.updateToolCursor();assert.equal(canvas.style.cursor,cursor);assert.equal(ctx.tool,tool);
    }
});
test('returning from an active board immediately restores the native cursor',()=>{
    const {ctx,canvas,pointer}=fixture();ctx.boardId='active';ctx.updateToolCursor();pointer.hidden=false;
    ctx.boardId='';ctx.updateToolCursor();assert.equal(canvas.style.cursor,'default');assert.equal(pointer.hidden,true);
    assert.match(source,/boardId = next;\s*updateToolCursor\(\);/);
    const setTool=source.slice(source.indexOf('    function setTool('),source.indexOf('\n    function selectPlacement('));
    assert.match(setTool,/updateToolCursor\(\);/);
});
test('local and remote pen cursors use a filled icon while the toolbar keeps its normal icon',()=>{
    const icon=fs.readFileSync('static/icons/board/pencil-cursor.svg','utf8'),html=fs.readFileSync('tablica.html','utf8');
    assert.match(icon,/fill="#fff"/);assert.match(icon,/stroke="#202631"/);assert.doesNotMatch(icon,/opacity=/);
    assert.match(source,/const icon=eraser\?'eraser':'pencil-cursor'/);
    assert.match(source,/pen\?'pencil-cursor':'mouse-pointer-2'/);
    assert.match(html,/id="localBoardCursor"[^>]*><img src="static\/icons\/board\/pencil-cursor.svg"/);
    assert.match(html,/data-tool="pen"[^>]*><img src="static\/icons\/board\/pencil.svg"/);
});
test('custom cursors override Konvas inner inline cursor without hiding selection handles or middle-button panning',()=>{
    const {ctx,canvas}=fixture();ctx.boardId='active';
    ctx.updateToolCursor();assert.equal(canvas.dataset.customCursor,'true');
    ctx.gesture={type:'middle-pan'};ctx.updateToolCursor();assert.equal(canvas.dataset.customCursor,'false');assert.equal(canvas.style.cursor,'grabbing');
    ctx.gesture=null;ctx.updateToolCursor();assert.equal(canvas.dataset.customCursor,'true');
    ctx.tool='select';ctx.updateToolCursor();assert.equal(canvas.dataset.customCursor,'false');
    const css=fs.readFileSync('static/whiteboard.css','utf8');
    assert.match(css,/#boardCanvas\[data-custom-cursor="true"\] \.konvajs-content[^}]+cursor:none!important/);
});
