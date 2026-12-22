const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const context={window:{}};vm.runInNewContext(fs.readFileSync('static/whiteboard-text.js','utf8'),context);const api=context.window.DSWhiteboardText;
test('ordinary text preserves literal special characters when opened in the mathematical editor',()=>{
    const tex=api.fromText('Pole koła\nx^2 / 3 & 20%');
    assert.ok(tex.startsWith('\\displaylines{'));assert.ok(tex.includes('\\text{Pole koła}'));assert.ok(tex.includes('\\&'));assert.ok(tex.includes('\\%'));
    assert.ok(tex.includes('\\\\'));
});
test('editable multi-line math is converted to ordinary supported LaTeX without changing fractions or exponents',()=>{
    const tex='\\displaylines{\\frac{1}{2}+x^{12}\\\\\\sqrt{x}}';
    assert.equal(api.renderTex(tex),'\\begin{aligned}&\\frac{1}{2}+x^{12}\\\\&\\sqrt{x}\\end{aligned}');
    assert.equal(api.renderTex('x^{2}'),'x^{2}');assert.equal(api.renderTex('\\frac{1}{\\placeholder{}}'),'\\frac{1}{\\square}');
    assert.equal(api.content('\\displaylines{}'),'');assert.equal(api.content('\\displaylines{\\text{}\\\\}'),'');assert.ok(api.content(tex));
    assert.equal(api.renderTex('\\displaylines{\\begin{matrix}1\\\\2\\end{matrix}\\\\x}'),'\\begin{aligned}&\\begin{matrix}1\\\\2\\end{matrix}\\\\&x\\end{aligned}');
});
test('text math remains lazy and local, with no compute engine, audio or always-visible extra controls',()=>{
    const source=fs.readFileSync('static/whiteboard-text.js','utf8'),html=fs.readFileSync('tablica.html','utf8');
    assert.match(source,/static\/lib\/mathlive\/mathlive\.min\.js\?v=0\.111\.4/);assert.match(source,/Field\.computeEngine=null/);assert.match(source,/Field\.soundsDirectory=null/);
    assert.match(html,/<math-field id="boardText"/);assert.doesNotMatch(html,/<script[^>]+src="static\/lib\/mathlive/);
    assert.ok(fs.existsSync('static/lib/mathlive/LICENSE.txt'));
});
