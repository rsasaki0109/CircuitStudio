// Arduino(C/C++風) スケッチ → 非同期 JavaScript への簡易トランスパイラ
// 行番号を保つため、トークン単位で置き換えて元の空白・改行をそのまま残す。

export const TYPE_WORDS = new Set([
  'void', 'int', 'long', 'short', 'float', 'double', 'bool', 'boolean', 'byte', 'char', 'unsigned', 'signed',
  'const', 'static', 'volatile', 'String', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t',
  'uint64_t', 'int64_t', 'size_t', 'word', 'auto', 'Servo', 'LiquidCrystal_I2C', 'Adafruit_NeoPixel', 'constexpr', 'inline', 'PROGMEM', 'register', 'extern',
]);
export const CLASSES = new Set(['Servo', 'LiquidCrystal_I2C', 'Adafruit_NeoPixel']);
const FLOAT_T = new Set(['float', 'double']);
const NON_INT = new Set(['float', 'double', 'String', 'Servo', 'LiquidCrystal_I2C', 'Adafruit_NeoPixel', 'void', 'char', 'bool', 'boolean', 'auto']);
const ASYNC_BUILTINS = new Set(['delay', 'delayMicroseconds', 'pulseIn']);
const INT_FUNCS = new Set(['millis', 'micros', 'analogRead', 'digitalRead', 'map', 'random']);
const KEYWORDS = new Set(['if', 'for', 'while', 'do', 'switch', 'return', 'else', 'case', 'break', 'continue']);
const MULTI = ['>>=', '<<=', '==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '->', '::'];

export class TranspileError extends Error {
  constructor(msg, line) { super(msg); this.line = line; }
}

export function tokenize(src) {
  const toks = [];
  let i = 0, line = 1, lineStart = true;
  const n = src.length;
  const push = (t, v) => { toks.push({ t, v, line }); for (const ch of v) if (ch === '\n') line++; };
  while (i < n) {
    const c = src[i];
    if (c === '\n') { push('ws', '\n'); i++; lineStart = true; continue; }
    if (c === ' ' || c === '\t' || c === '\r') {
      let j = i; while (j < n && (src[j] === ' ' || src[j] === '\t' || src[j] === '\r')) j++;
      push('ws', src.slice(i, j)); i = j; continue;
    }
    if (c === '#' && lineStart) {
      let j = i;
      while (j < n && src[j] !== '\n') { if (src[j] === '\\' && src[j + 1] === '\n') j += 2; else j++; }
      push('pp', src.slice(i, j)); i = j; continue;
    }
    lineStart = false;
    if (c === '/' && src[i + 1] === '/') {
      let j = src.indexOf('\n', i); if (j < 0) j = n;
      push('comment', src.slice(i, j)); i = j; continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      let j = src.indexOf('*/', i + 2); j = j < 0 ? n : j + 2;
      push('comment', src.slice(i, j)); i = j; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      if (src[j] !== c) throw new TranspileError(`文字列が閉じていません（${c} が足りません）`, line);
      j++;
      push(c === '"' ? 'str' : 'chr', src.slice(i, j)); i = j; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1]))) {
      const m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([uUlLfF]*)/.exec(src.slice(i));
      const num = m[1];
      const tok = { t: 'num', v: num, line, float: /[.eE]/.test(num) && !/^0[xX]/.test(num) };
      toks.push(tok);
      i += m[0].length; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1; while (j < n && /[A-Za-z0-9_]/.test(src[j])) j++;
      push('id', src.slice(i, j)); i = j; continue;
    }
    let p = MULTI.find((m) => src.startsWith(m, i)) || c;
    push('punct', p); i += p.length;
  }
  return toks;
}

/** トランスパイル。{ code, userFns } を返す */
export function transpile(src) {
  const toks = tokenize(src);
  const out = toks.map((t) => t.v);
  const sig = [];
  toks.forEach((t, i) => { if (t.t !== 'ws' && t.t !== 'comment') sig.push(i); });
  const T = (k) => toks[sig[k]];
  const V = (k) => (k >= 0 && k < sig.length ? toks[sig[k]].v : undefined);
  const isP = (k, v) => { const t = T(k); return !!t && t.t === 'punct' && t.v === v; };
  const set = (k, s) => { out[sig[k]] = s; };
  const app = (k, s) => { out[sig[k]] += s; };
  // 括弧ラッパーなどの前置きは別配列に溜め、await より外側に出力する
  const prefix = toks.map(() => '');
  const pre = (k, s) => { prefix[sig[k]] = s + prefix[sig[k]]; };
  const awaitTok = (k) => { out[sig[k]] = 'await ' + out[sig[k]]; };
  const PAIR = { '(': ')', '[': ']', '{': '}' };
  const matchClose = (k) => {
    const o = V(k), cl = PAIR[o];
    let d = 0;
    for (let j = k; j < sig.length; j++) {
      if (isP(j, o)) d++;
      else if (isP(j, cl)) { d--; if (d === 0) return j; }
    }
    throw new TranspileError(`「${o}」に対応する「${cl}」がありません`, T(k).line);
  };
  const matchOpen = (k) => {
    const cl = V(k), o = { ')': '(', ']': '[', '}': '{' }[cl];
    let d = 0;
    for (let j = k; j >= 0; j--) {
      if (isP(j, cl)) d++;
      else if (isP(j, o)) { d--; if (d === 0) return j; }
    }
    return -1;
  };

  // 括弧の対応チェック
  {
    const st = [];
    for (let k = 0; k < sig.length; k++) {
      const t = T(k);
      if (t.t !== 'punct') continue;
      if (PAIR[t.v]) st.push(k);
      else if (t.v === ')' || t.v === ']' || t.v === '}') {
        const o = st.pop();
        if (o === undefined) throw new TranspileError(`余分な「${t.v}」があります`, t.line);
        if (PAIR[V(o)] !== t.v) throw new TranspileError(`「${V(o)}」が閉じられていません（「${PAIR[V(o)]}」の付け忘れ？）`, T(o).line);
      }
    }
    if (st.length) throw new TranspileError(`「${V(st[st.length - 1])}」が閉じられていません`, T(st[st.length - 1]).line);
  }

  const isStmtStart = (k) => {
    if (k === 0) return true;
    const p = T(k - 1);
    return p.t === 'pp' || (p.t === 'punct' && [';', '{', '}', '(', ':'].includes(p.v)) || (p.t === 'id' && p.v === 'else');
  };
  const parseDecl = (k, depth) => {
    let j = k;
    const types = [];
    while (j < sig.length && (TYPE_WORDS.has(V(j)) || (types.length && (isP(j, '*') || isP(j, '&'))))) { types.push(V(j)); j++; }
    if (!types.length) return null;
    const t = T(j);
    if (!t || t.t !== 'id' || TYPE_WORDS.has(t.v)) return null;
    // クラス型の `Cls name(args);` はコンストラクタ呼び出し
    const isFn = depth === 0 && isP(j + 1, '(') && !types.some((x) => CLASSES.has(x));
    return { k, types, nameK: j, isFn };
  };
  const kindOf = (types) => {
    if (types.some((t) => FLOAT_T.has(t))) return 'float';
    if (types.includes('String')) return 'string';
    const cls = types.find((x) => CLASSES.has(x));
    if (cls) return 'obj:' + cls;
    if (types.includes('bool') || types.includes('boolean')) return 'bool';
    if (types.includes('char') && !types.includes('unsigned')) return 'char';
    if (types.includes('void')) return 'void';
    if (types.includes('auto')) return 'auto';
    return 'int';
  };

  // 事前走査: ユーザー関数・整数変数
  const userFns = new Set();
  const intFns = new Set(INT_FUNCS);
  const intVars = new Set(), otherVars = new Set();
  {
    let depth = 0;
    for (let k = 0; k < sig.length; k++) {
      if (isP(k, '{')) depth++;
      else if (isP(k, '}')) depth--;
      else if (T(k).t === 'id' && TYPE_WORDS.has(V(k)) && isStmtStart(k)) {
        const d = parseDecl(k, depth);
        if (!d) continue;
        const kind = kindOf(d.types);
        const name = V(d.nameK);
        if (d.isFn) {
          const m = matchClose(d.nameK + 1);
          if (isP(m + 1, '{')) { userFns.add(name); if (kind === 'int') intFns.add(name); }
          // 引数の型
          let pk = d.nameK + 2;
          while (pk < m) {
            const pd = parseDecl(pk, 1);
            if (pd) { (kindOf(pd.types) === 'int' && !isP(pd.nameK + 1, '[') ? intVars : otherVars).add(V(pd.nameK)); pk = pd.nameK + 1; } else pk++;
          }
        } else {
          // 宣言子を順に
          let j = d.nameK;
          while (j < sig.length) {
            if (T(j).t === 'id') (kind === 'int' && !isP(j + 1, '[') ? intVars : otherVars).add(V(j));
            let e = j + 1, nest = 0;
            while (e < sig.length) {
              if (isP(e, '(') || isP(e, '[') || isP(e, '{')) nest++;
              else if (isP(e, ')') || isP(e, ']') || isP(e, '}')) { if (nest === 0) break; nest--; }
              else if (nest === 0 && (isP(e, ',') || isP(e, ';'))) break;
              e++;
            }
            if (isP(e, ',')) { j = e + 1; while (isP(j, '*')) j++; } else break;
          }
        }
      }
    }
  }
  for (const v of otherVars) intVars.delete(v);

  const loopBodies = new Set();
  const isOperandStart = (k) => {
    const t = T(k);
    if (!t) return false;
    return t.t === 'id' || t.t === 'num' || t.t === 'str' || t.t === 'chr' || (t.t === 'punct' && ['(', '-', '!', '~', '+'].includes(t.v));
  };
  const intOperandEnd = (k) => {
    // k が整数オペランドの最後のトークンなら、その開始位置を返す
    const t = T(k);
    if (!t) return -1;
    if (t.t === 'num') return t.float ? -1 : k;
    if (t.t === 'id') return intVars.has(t.v) && !isP(k - 1, '.') ? k : -1;
    if (isP(k, ')')) {
      const o = matchOpen(k);
      if (o > 0 && T(o - 1).t === 'id' && intFns.has(V(o - 1)) && !isP(o - 2, '.')) return o - 1;
      return -1;
    }
    if (isP(k, ']')) {
      const o = matchOpen(k);
      if (o > 0 && T(o - 1).t === 'id' && intVars.has(V(o - 1))) return o - 1;
      return -1;
    }
    return -1;
  };
  const findExprEnd = (s) => {
    // s から始まる式の終わり（, ; ) ] } の直前）
    let nest = 0, e = s;
    while (e < sig.length) {
      if (isP(e, '(') || isP(e, '[') || isP(e, '{')) nest++;
      else if (isP(e, ')') || isP(e, ']') || isP(e, '}')) { if (nest === 0) break; nest--; }
      else if (nest === 0 && (isP(e, ',') || isP(e, ';'))) break;
      e++;
    }
    return e;
  };

  let depth = 0;
  let curFnStart = -1;
  const skipEq = new Set();
  const skipNew = new Set();
  const hoists = [];
  for (let k = 0; k < sig.length; k++) {
    const t = T(k), v = t.v;
    if (t.t === 'pp') { set(k, convertPP(v)); continue; }
    if (t.t === 'punct') {
      if (v === '{') { depth++; if (loopBodies.has(k)) app(k, ' await __tick();'); continue; }
      if (v === '}') { depth--; continue; }
      if (v === '(') {
        // キャスト (int)x → ~~x, (float)x → +x
        let j = k + 1;
        const types = [];
        while (TYPE_WORDS.has(V(j)) || (types.length && isP(j, '*'))) { types.push(V(j)); j++; }
        if (types.length && isP(j, ')') && isOperandStart(j + 1)) {
          const kind = kindOf(types);
          set(k, '');
          for (let q = k + 1; q < j; q++) set(q, '');
          set(j, kind === 'int' ? '~~' : kind === 'float' ? '+' : '');
          k = j;
        }
        continue;
      }
      if (v === '/') {
        // 整数同士の割り算は切り捨て
        const R = k + 1;
        const rt = T(R);
        const rIsInt = rt && ((rt.t === 'num' && !rt.float) || (rt.t === 'id' && intVars.has(rt.v) && !isP(R + 1, '(') && !isP(R + 1, '[') && !isP(R + 1, '.')));
        if (rIsInt) {
          const L = intOperandEnd(k - 1);
          if (L >= 0) {
            const P = T(L - 1);
            const bad = P && ((P.t === 'punct' && ['*', '/', '%', '.', ')', ']', '++', '--'].includes(P.v)));
            if (!bad) { pre(L, '__int('); app(R, ')'); }
          }
        }
        continue;
      }
      if (v === '=' && !skipEq.has(k) && k > 0 && T(k - 1).t === 'id' && intVars.has(V(k - 1)) && !isP(k - 2, '.') && !isP(k - 2, ']')) {
        // 整数変数への代入は整数化
        const e = findExprEnd(k + 1);
        if (e > k + 1 && !isP(k + 1, '{')) { pre(k + 1, '__int('); app(e - 1, ')'); }
        continue;
      }
      continue;
    }
    if (t.t === 'id') {
      if (TYPE_WORDS.has(v)) {
        if (skipNew.has(k)) continue;
        if (isStmtStart(k)) {
          const d = parseDecl(k, depth);
          if (d) { k = handleDecl(d); continue; }
        }
        if (isP(k + 1, '(')) {
          const kind = kindOf([v]);
          if (v === 'String') continue;
          if (CLASSES.has(v)) { set(k, 'new ' + v); continue; }
          set(k, kind === 'float' ? '__float' : kind === 'char' ? '__char' : kind === 'bool' ? 'Boolean' : '__int');
          continue;
        }
        if (v === 'const' || v === 'static' || v === 'volatile' || v === 'unsigned' || v === 'signed') set(k, '');
        continue;
      }
      if (isP(k + 1, '(') && !isP(k - 1, '.') && (ASYNC_BUILTINS.has(v) || userFns.has(v))) { awaitTok(k); continue; }
      if ((v === 'for' || v === 'while') && isP(k + 1, '(')) {
        const m = matchClose(k + 1);
        if (isP(m + 1, '{')) loopBodies.add(m + 1);
        else if (!isP(m + 1, ';') && m + 1 < sig.length && !KEYWORDS.has(V(m + 1))) {
          const e = findExprEnd(m + 1);
          if (isP(e, ';')) { pre(m + 1, '{ await __tick(); '); app(e, ' }'); }
        }
        continue;
      }
      if (v === 'do' && isP(k + 1, '{')) loopBodies.add(k + 1);
      if (v === 'NULL') set(k, 'null');
      // String のメソッド: s.length() → s.length、s.trim(); → s = s.trim();
      if (isP(k - 1, '.') && isP(k + 1, '(')) {
        if (v === 'length' && isP(k + 2, ')')) { set(k + 1, ''); set(k + 2, ''); }
        else if (['trim', 'toUpperCase', 'toLowerCase'].includes(v) && isP(k + 2, ')') && isP(k + 3, ';') && T(k - 2).t === 'id' && isStmtStart(k - 2)) {
          pre(k - 2, V(k - 2) + ' = ');
        }
      }
      continue;
    }
  }

  function handleDecl(d) {
    const { k, types, nameK, isFn } = d;
    const kind = kindOf(types);
    for (let q = k; q < nameK; q++) set(q, '');
    if (isFn) {
      set(k, 'async function');
      curFnStart = k;
      const m = matchClose(nameK + 1);
      for (let q = nameK + 2; q < m; q++) {
        const vv = V(q);
        if (TYPE_WORDS.has(vv) || isP(q, '*') || isP(q, '&')) set(q, '');
        else if (isP(q, '[')) { const c = matchClose(q); for (let z = q; z <= c; z++) set(z, ''); q = c; }
      }
      if (isP(m + 1, ';')) {
        // プロトタイプ宣言は削除
        for (let q = k; q <= m + 1; q++) set(q, '');
        return m + 1;
      }
      return m;
    }
    set(k, 'let');
    // 宣言子
    let j = nameK;
    while (j < sig.length) {
      const name = j;
      let j2 = j + 1;
      const dims = [];
      while (isP(j2, '[')) {
        const c = matchClose(j2);
        const txt = [];
        for (let z = sig[j2] + 1; z < sig[c]; z++) txt.push(out[z]);
        dims.push(txt.join('').trim());
        for (let z = j2; z <= c; z++) set(z, '');
        j2 = c + 1;
      }
      let e;
      if (isP(j2, '=')) {
        skipEq.add(j2);
        if (isP(j2 + 1, '{')) {
          const c = matchClose(j2 + 1);
          for (let z = j2 + 1; z <= c; z++) {
            if (isP(z, '{')) { toks[sig[z]].v = '['; set(z, '['); }
            else if (isP(z, '}')) { toks[sig[z]].v = ']'; set(z, ']'); }
          }
          e = findExprEnd(c + 1);
        } else {
          e = findExprEnd(j2 + 1);
          if (kind.startsWith('obj:') && T(j2 + 1).t === 'id' && CLASSES.has(V(j2 + 1))) { set(j2 + 1, 'new ' + V(j2 + 1)); skipNew.add(j2 + 1); }
          if (kind === 'int' && !dims.length && e > j2 + 1) { pre(j2 + 1, '__int('); app(e - 1, ')'); }
        }
      } else if (isP(j2, '(') && kind.startsWith('obj:')) {
        app(name, ' = new ' + kind.slice(4));
        e = matchClose(j2) + 1;
      } else {
        e = j2;
        const last = dims.length ? j2 - 1 : name;
        let init;
        if (dims.length) init = `__arr(${dims.map((x) => x || 0).join(', ')})`;
        else if (kind.startsWith('obj:')) init = `new ${kind.slice(4)}()`;
        else init = { string: '""', bool: 'false', char: "'\\0'" }[kind] || '0';
        app(last, ' = ' + init);
      }
      if (isP(e, ',')) {
        j = e + 1;
        while (isP(j, '*')) { set(j, ''); j++; }
      } else {
        if (types.includes('static') && depth > 0 && curFnStart >= 0 && isP(e, ';')) hoists.push({ from: k, to: e, fn: curFnStart });
        break;
      }
    }
    return nameK;
  }

  // static ローカル変数は関数の外へ移動（値を保持するため）
  for (const h of hoists) {
    let txt = '';
    for (let z = sig[h.from]; z <= sig[h.to]; z++) {
      txt += prefix[z] + out[z];
      prefix[z] = '';
      out[z] = out[z].includes('\n') ? out[z].replace(/[^\n]/g, '') : '';
    }
    prefix[sig[h.fn]] = txt.replace(/\s*\n\s*/g, ' ') + ' ' + prefix[sig[h.fn]];
  }

  return { code: out.map((o, i) => prefix[i] + o).join(''), userFns: [...userFns] };
}

function convertPP(line) {
  const m = /^#\s*define\s+([A-Za-z_]\w*)(\(?)(.*)$/s.exec(line);
  if (m) {
    if (m[2]) return `/* 関数マクロは未対応: ${m[1]} */`;
    const val = m[3].replace(/\\\n/g, ' ').replace(/\/\/.*$/, '').trim();
    if (!val) return '';
    return `const ${m[1]} = ${val};`;
  }
  return ''; // #include など
}
