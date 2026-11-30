const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8'),css=fs.readFileSync('static/whiteboard.css','utf8');
test('mobile tools collapse to hand and pen, with student authoring controls hidden by role',()=>{
    assert.match(html,/id="moreToolsToggle"[^>]+aria-expanded="false"/);
    assert.match(css,/\.board-toolbar:not\(\.tools-expanded\) \.mobile-extra/);
    assert.match(css,/\.board-toolbar:not\(\.tools-expanded\) #moreTools/);
    for(const id of ['showLessons','insertFormula','showSheets'])assert.match(html,new RegExp(`id="${id}" data-teacher-tool`));
    assert.match(html,/data-tool="text" data-teacher-tool/);
    assert.match(js,/document\.querySelectorAll\('\[data-teacher-tool\]'\)/);
    assert.match(js,/if\(!isTeacher&&value==='text'\)return/);
});
test('the compact line controls offer solid and dashed only and a snapping stroke slider',()=>{
    assert.deepEqual([...html.matchAll(/data-line-style="([^"]+)"/g)].map(m=>m[1]),['solid','dashed']);
    assert.match(html,/data-line-style="dashed" data-shortcut="s"/);
    assert.match(html,/id="strokeWidth" type="range"[^>]*step="1"/);
    assert.doesNotMatch(html,/data-width=/);
    assert.match(js,/stroke=\[1,2,3,4,6,8,12\]/);
});
test('the default pen width and its slider both start at three',()=>{
    const slider=html.match(/<input id="strokeWidth"[^>]+>/)[0];
    const widths=js.match(/stroke=\[([\d,]+)\]/)[1].split(',').map(Number);
    const index=Number(slider.match(/\bvalue="(\d+)"/)[1]);
    assert.equal(widths[index],3);
    assert.match(slider,/aria-valuetext="3"/);
    assert.match(html,/<output id="strokeValue"[^>]*>3<\/output>/);
    assert.match(js,/let tool = "pen", color = "#202631", stroke = 3,/);
});
test('all normal viewport changes respect the top boundary and mouse-wheel dragging preserves the active tool',()=>{
    assert.match(js,/stage\.y\(M\.viewY\(stage\.y\(\),stage\.scaleY\(\),stage\.height\(\),boardTop,boardBottom,workspaceTop\(\)\)\)/);
    assert.match(js,/event\.button!==1\|\|!boardId/);
    assert.match(js,/gesture=\{type:'middle-pan'\}/);
    assert.match(js,/setTool\(tool,true\);status\(\)/);
    assert.match(js,/canvas\.setPointerCapture\(event\.pointerId\)/);
});
test('older content above zero remains reachable while new empty boards start at zero',()=>{
    const model=require('../static/whiteboard-model.js');
    assert.equal(model.topBoundary([]),0);
    assert.equal(model.topBoundary([{y:120},{y:50}]),0);
    assert.equal(model.topBoundary([{y:-595.98},{y:50}]),-616);
    assert.equal(model.topBoundary([{y:40,points:[0,0,10,-100]}]),-84);
    assert.equal(model.topBoundary([null,{y:-28}]),-28);
});
test('selection uses a rectangle and atomic group moves instead of image hover handles',()=>{
    assert.doesNotMatch(html,/id="imageMoveHandle"/);
    assert.doesNotMatch(js,/imageHoverTimer|bindImageHandle/);
    assert.match(js,/type:'marquee'/);assert.match(js,/type:'selection-move'/);
    assert.match(js,/M\.linkedSelection/);assert.match(js,/expected_version:item\.version/);
});
