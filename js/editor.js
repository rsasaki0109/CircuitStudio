// 軽量コードエディタ（textarea + シンタックスハイライト）
const KW = new Set(['if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'true', 'false', 'new', 'sizeof', 'NULL']);
const TYPES = new Set(['void', 'int', 'long', 'short', 'float', 'double', 'bool', 'boolean', 'byte', 'char', 'unsigned', 'signed', 'const', 'static', 'volatile', 'String', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t', 'size_t', 'word', 'Servo', 'auto']);
const CONSTS = new Set(['HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'PI', 'DEC', 'HEX', 'BIN', 'OCT']);
const FNS = new Set(['setup', 'loop', 'pinMode', 'digitalWrite', 'digitalRead', 'analogRead', 'analogWrite', 'delay', 'delayMicroseconds', 'millis', 'micros', 'tone', 'noTone', 'map', 'constrain', 'random', 'randomSeed', 'min', 'max', 'abs', 'Serial', 'print', 'println', 'begin', 'available', 'read', 'attach', 'write', 'pow', 'sqrt', 'sin', 'cos']);

const escH = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

export function highlight(src) {
  const re = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[^\n]*)|(\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+\.?\d*(?:[eE][+-]?\d+)?)[uUlLfF]*\b)|([A-Za-z_]\w*)/gm;
  let out = '', last = 0, m;
  while ((m = re.exec(src))) {
    out += escH(src.slice(last, m.index));
    const [t] = m;
    let cls = null;
    if (m[1]) cls = 'com';
    else if (m[2]) cls = 'str';
    else if (m[3]) cls = 'pp';
    else if (m[4]) cls = 'num';
    else if (m[5]) cls = TYPES.has(t) ? 'type' : KW.has(t) ? 'kw' : CONSTS.has(t) ? 'const' : FNS.has(t) ? 'fn' : null;
    out += cls ? `<span class="c-${cls}">${escH(t)}</span>` : escH(t);
    last = m.index + t.length;
  }
  return out + escH(src.slice(last)) + '\n';
}

export function createEditor(root, { onChange } = {}) {
  root.classList.add('code-editor');
  root.innerHTML = '<div class="gutter"></div><div class="code-wrap"><pre class="hl" aria-hidden="true"><code></code></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" aria-label="スケッチ"></textarea></div>';
  const gutter = root.querySelector('.gutter');
  const pre = root.querySelector('pre');
  const code = pre.querySelector('code');
  const ta = root.querySelector('textarea');
  let errLine = null;

  function refresh() {
    code.innerHTML = highlight(ta.value);
    const n = ta.value.split('\n').length;
    let g = '';
    for (let i = 1; i <= n; i++) g += `<div${i === errLine ? ' class="err"' : ''}>${i}</div>`;
    gutter.innerHTML = g;
    syncScroll();
  }
  function syncScroll() {
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
    gutter.scrollTop = ta.scrollTop;
  }
  ta.addEventListener('scroll', syncScroll);
  ta.addEventListener('input', () => { errLine = null; refresh(); onChange && onChange(ta.value); });

  const replaceSel = (text, selStart, selEnd) => {
    // execCommand で入力すると Ctrl+Z が効く
    ta.focus();
    if (!document.execCommand || !document.execCommand('insertText', false, text)) {
      ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
    if (selStart != null) ta.setSelectionRange(selStart, selEnd);
  };

  ta.addEventListener('keydown', (e) => {
    const v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
    const lineStart = v.lastIndexOf('\n', s - 1) + 1;
    if (e.key === 'Tab') {
      e.preventDefault();
      if (s === en && !e.shiftKey) { replaceSel('  '); return; }
      const ls = lineStart, le = v.indexOf('\n', en - (en > s && v[en - 1] === '\n' ? 1 : 0));
      const end = le < 0 ? v.length : le;
      const block = v.slice(ls, end);
      const nb = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
      ta.setSelectionRange(ls, end);
      replaceSel(nb, ls, ls + nb.length);
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const line = v.slice(lineStart, s);
      let ind = /^[ \t]*/.exec(line)[0];
      const prevCh = v.slice(lineStart, s).trimEnd().slice(-1);
      if (prevCh === '{') ind += '  ';
      if (prevCh === '{' && v[en] === '}') {
        replaceSel('\n' + ind + '\n' + ind.slice(2));
        const p = s + 1 + ind.length;
        ta.setSelectionRange(p, p);
      } else replaceSel('\n' + ind);
    } else if (e.key === '}' && s === en) {
      const line = v.slice(lineStart, s);
      if (/^[ \t]+$/.test(line)) {
        e.preventDefault();
        ta.setSelectionRange(lineStart, s);
        replaceSel(line.slice(0, Math.max(0, line.length - 2)) + '}');
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      const le = v.indexOf('\n', en);
      const end = le < 0 ? v.length : le;
      const block = v.slice(lineStart, end);
      const lines = block.split('\n');
      const allC = lines.every((l) => /^\s*\/\//.test(l) || !l.trim());
      const nb = lines.map((l) => (allC ? l.replace(/^(\s*)\/\/ ?/, '$1') : l.trim() ? l.replace(/^(\s*)/, '$1// ') : l)).join('\n');
      ta.setSelectionRange(lineStart, end);
      replaceSel(nb, lineStart, lineStart + nb.length);
    }
  });

  return {
    get value() { return ta.value; },
    set value(v) { ta.value = v; errLine = null; refresh(); ta.scrollTop = 0; },
    markError(line) {
      errLine = line || null;
      refresh();
      if (line) {
        const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
        ta.scrollTop = Math.max(0, (line - 5) * lh);
        syncScroll();
      }
    },
    clearError() { if (errLine) { errLine = null; refresh(); } },
    focus() { ta.focus(); },
  };
}
