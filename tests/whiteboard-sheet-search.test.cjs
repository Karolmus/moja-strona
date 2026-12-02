const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const S=require('../static/whiteboard-sheet-search.js');
const viewport={width:600,height:800,convertToViewportPoint:(x,y)=>[x,800-y]};
function item(str,x,y,width=100){return{str,transform:[20,0,0,20,x,y],height:20,width,fontName:'A'};}
const index=items=>S.index({items,styles:{A:{ascent:.8,descent:-.2}}},viewport);
test('sheet search ignores case, Polish accents and extra whitespace',()=>{
    assert.equal(S.normalize('  WARTOŚĆ  bezwzględna\n ŁĄCZNIE '),'wartosc bezwzgledna lacznie');
    const data=index([item('WARTOŚĆ BEZWZGLĘDNA',20,700,240)]);
    assert.equal(S.find(data,'wartosc bezwzgledna').length,1);assert.deepEqual(S.find(data,'   '),[]);assert.deepEqual(S.find(data,'.*'),[]);
});
test('search joins words across PDF text runs and preserves highlight geometry',()=>{
    const data=index([item('Funkcja',20,700,70),item('kwadratowa',100,700,110),item('Funkcja',20,600,70),item('liniowa',100,600,70)]);
    assert.equal(S.find(data,'funkcja').length,2);const match=S.find(data,'funkcja kwadratowa')[0];assert.equal(match.rects.length,2);
    assert.deepEqual(match.rects[0],{x:20/600,y:84/800,width:70/600,height:20/800});
    assert.equal(S.find(data,'kwadratowa funkcja').length,1);
});
test('a topic split into contiguous font runs remains searchable without adding spaces',()=>{
    const data=index([item('Loga',20,700,40),item('rytmy',60,700,50),item(' ',110,700,10),item('liczb',120,700,50)]);
    assert.equal(data.text,'logarytmy liczb');assert.equal(S.find(data,'logarytmy')[0].rects.length,2);
});
test('sheet search uses only extracted text and highlights, never OCR or board image uploads',()=>{
    const js=fs.readFileSync('static/whiteboard-materials.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
    assert.match(js,/pdfPage\.getTextContent\(\)/);assert.match(js,/current!==searchVersion\|\|documentVersion!==version/);
    assert.match(js,/searchTimer=setTimeout\(runSearch,250\)/);assert.match(js,/pageText\.has\(number\)/);
    assert.match(html,/id="sheetSearch"[^>]*type="search"/);
    assert.match(html,/id="showHomework"[^>]*>[\s\S]*?class="tool-badge"[^>]*>PD<\/span>/);
});
