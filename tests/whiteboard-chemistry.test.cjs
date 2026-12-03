const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const C=require('../static/whiteboard-chemistry.js'),G=require('../static/whiteboard-geometry.js');
function formula(value){const valence=value.atoms.map(()=>0);for(const {a,b,order} of value.bonds){valence[a]+=order;valence[b]+=order;}for(const n of valence)assert.ok(n<=4&&n>0);return[value.atoms.length,valence.reduce((sum,n)=>sum+4-n,0)];}
test('aromatic and cyclic templates have correct connectivity and implicit hydrogen counts',()=>{
    for(const [shape,c,h] of [['benzene',6,6],['aromatic',6,6],['toluene',7,8],['ethylbenzene',8,10],['styrene',8,8],['naphthalene',10,8],['cyclopentane',5,10],['cyclohexane',6,12]])assert.deepEqual(formula(C.model('chem-'+shape)),[c,h],shape);
    const fused=C.model('chem-naphthalene');assert.equal(fused.bonds.length,11);assert.equal(fused.bonds.filter(b=>b.order===2).length,5);
    assert.equal(C.model('chem-aromatic').circles.length,1);
});
test('chains from two to twelve carbons preserve bond orders and a linear triple-bond neighborhood',()=>{
    for(let n=2;n<=12;n++)for(const [shape,hydrogens] of [['chain',2*n+2],['alkene',2*n],['alkyne',2*n-2]]){
        const model=C.model('chem-'+shape,n);assert.deepEqual(formula(model),[n,hydrogens]);
        if(shape==='alkyne')for(const [i,p] of model.atoms.entries())if(i>0&&i<Math.min(3,n-1)){const a=model.atoms[i-1],b=model.atoms[i+1];assert.ok(Math.abs((p[0]-a[0])*(b[1]-p[1])-(p[1]-a[1])*(b[0]-p[0]))<1e-8);}
    }
    for(let n=3;n<=12;n++)assert.deepEqual(formula(C.model('chem-branched',n)),[n+1,2*(n+1)+2]);
    for(const value of [0,1,13,2.5,NaN,'6'])assert.throws(()=>C.model('chem-chain',value));assert.throws(()=>C.model('chem-branched',2));
});
test('all chemical vectors and previews are finite, inside their box and share the regular board renderer',()=>{
    for(const definition of C.templates){
        const size=C.size(definition.id),items=C.primitives(definition.id,size.width,size.height);
        assert.deepEqual(G.primitives(definition.id,size.width,size.height),items);assert.equal(G.vertices(definition.id),null);
        for(const item of items)if(item.points)for(let i=0;i<item.points.length;i++){assert.ok(Number.isFinite(item.points[i]));assert.ok(item.points[i]>=0&&item.points[i]<=(i%2?size.height:size.width));}
        const svg=C.preview(definition.id);assert.match(svg,/<svg/);assert.doesNotMatch(svg,/NaN|Infinity|undefined|<script/);
    }
    assert.equal(new Set(C.templates.map(item=>C.preview(item.id))).size,C.templates.length);
});
test('nine glassware symbols keep their natural proportions and contain only compact vector primitives',()=>{
    const glass=C.templates.filter(item=>item.glass);assert.equal(glass.length,9);
    for(const definition of glass){
        assert.deepEqual(C.size(definition.id),{width:definition.width,height:definition.height});
        assert.throws(()=>C.model(definition.id));
        for(const [w,h] of [[1,1],[definition.width,definition.height],[400,260]])for(const item of C.primitives(definition.id,w,h)){
            assert.ok(['line','ellipse'].includes(item.kind));
            if(item.kind==='ellipse'){
                assert.ok(item.x-item.rx>=0&&item.x+item.rx<=w);
                assert.ok(item.y-item.ry>=0&&item.y+item.ry<=h);
            }else for(let i=0;i<item.points.length;i++)assert.ok(item.points[i]>=0&&item.points[i]<=(i%2?h:w));
        }
        assert.ok(JSON.stringify({type:'diagram',shape:definition.id,...C.size(definition.id),x:0,y:0,color:'#202631',stroke:2}).length<200);
    }
    assert.ok(C.primitives('chem-cylinder',92,220).length>10);
    assert.ok(C.primitives('chem-burette',80,240).length>15);
    assert.ok(C.primitives('chem-volumetric-flask',100,216).some(p=>p.points?.length===4&&p.points[1]===p.points[3]));
});
test('isotopes use upright symbols with left-hand mass and atomic numbers aligned next to the symbol',()=>{
    assert.deepEqual(C.isotope(' c ',14),{symbol:'C',mass:14,atomicNumber:6,tex:'{}^{14}_{\\phantom{0}6}\\mathrm{C}'});
    for(const [symbol,mass,z] of [['H',1,1],['He',4,2],['Na',23,11],['CL',37,17],['Fe',56,26],['U',235,92],['Og',294,118]]){
        const value=C.isotope(symbol,mass);assert.equal(value.atomicNumber,z);assert.equal(value.mass,mass);
        assert.deepEqual(C.element(symbol),{symbol:value.symbol,atomicNumber:z});
        assert.match(value.tex,/^\{\}\^\{\d+\}_\{(?:\\phantom\{0+\})?\d+\}\\mathrm\{[A-Z][a-z]?\}$/);
    }
    for(const symbol of [null,undefined,12,'','X','Car','C<script>','\\mathrm{C}']){assert.equal(C.element(symbol),null);assert.throws(()=>C.isotope(symbol,14));}
    for(const mass of [undefined,null,'14',NaN,Infinity,-1,0,5,14.5,401])assert.throws(()=>C.isotope('C',mass));
    assert.equal(C.isotope('C',6).mass,6);
});
test('the chemistry trigger is adjacent to shapes and templates are vector diagrams rather than uploaded images',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(html,/id="toggleGeometry"[^\n]*\n\s*<button[^>]*id="toggleChemistry"/);
    assert.ok(html.indexOf('static/whiteboard-chemistry.js')<html.indexOf('static/whiteboard-geometry.js'));
    const start=js.indexOf('    function insertChemical('),body=js.slice(start,js.indexOf('\n    function ',start+5));
    assert.match(body,/type:'diagram'/);assert.match(body,/stroke:2/);assert.match(body,/selectPlacement\(key\)/);assert.doesNotMatch(body,/insertImage|upload|toDataURL/);
    assert.match(html,/id="chemistryGlass"[^>]+role="tabpanel"/);
    assert.match(html,/id="isotopeAtomic"[^>]*readonly/);
    assert.match(js,/type:'formula',tex:isotope.tex/);
});
test('chemistry tools are temporarily hidden and cannot be opened, while existing chemical objects still render',()=>{
    const html=fs.readFileSync('tablica.html','utf8'),js=fs.readFileSync('static/whiteboard.js','utf8');
    assert.match(html,/<button[^>]+id="toggleChemistry"[^>]+ hidden>/);
    assert.match(html,/<section[^>]+id="chemistryToolbar"[^>]+ hidden>/);
    const start=js.indexOf('    function toggleChemistry('),end=js.indexOf('\n    function ',start+5),panel={hidden:true},geometry={hidden:false};
    const context={$:id=>({toggleChemistry:{hidden:true},chemistryToolbar:panel,geometryToolbar:geometry})[id]};
    const vm=require('node:vm');vm.createContext(context);vm.runInContext(js.slice(start,end),context);context.toggleChemistry(true);
    assert.equal(panel.hidden,true);assert.equal(geometry.hidden,false);
    assert.ok(G.primitives('chem-benzene',120,120).length);assert.ok(G.primitives('chem-beaker',156,156).length);
});
