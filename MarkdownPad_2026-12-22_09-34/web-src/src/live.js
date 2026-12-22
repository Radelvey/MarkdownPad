// 行内即时渲染：用 contenteditable 承载"当前块"，文本内容始终等于 Markdown 源码，
// 行内标记（** * ` ~~ [](…) $）只在光标位于该片段内时显示，其余时候隐藏，文字按渲染样式显示。
import { esc, cleanStyle } from './markdown.js';

const RAW_KINDS = new Set(['fence', 'math', 'table', 'html']);

export function isMonoRaw(raw, kindOf) {
  return RAW_KINDS.has(kindOf(raw)) || /^---[ \t]*\n/.test(raw);
}

// ---------- 行内解析 ----------
function wrap(cls, open, inner, close, s, e) {
  return `<span class="tok ${cls}" data-s="${s}" data-e="${e}"><span class="mk">${esc(open)}</span>${inner}<span class="mk">${esc(close)}</span></span>`;
}

/** 在 rest 开头匹配 <span style="…">…</span>，按嵌套深度找到对应的 </span> */
function matchStyleSpan(rest) {
  const o = /^<span style="([^"]*)">/.exec(rest);
  if (!o) return null;
  const re = /<span\b[^>]*>|<\/span>/gi;
  re.lastIndex = o[0].length;
  let depth = 1;
  let t;
  while ((t = re.exec(rest))) {
    if (t[0][1] === '/') {
      if (--depth === 0) {
        return { open: o[0], style: o[1], inner: rest.slice(o[0].length, t.index), close: t[0], len: t.index + t[0].length };
      }
    } else depth++;
  }
  return null;
}

function inline(s, off) {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      out += esc(s.slice(i, i + 2));
      i += 2;
      continue;
    }
    const rest = s.slice(i);
    let m = null;
    let sp = null;
    if (ch === '`' && (m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest))) {
      out += wrap('t-code', m[1], esc(m[2]), m[1], off + i, off + i + m[0].length);
    } else if (ch === '!' && (m = /^!\[([^\]]*)\]\(([^)]*)\)/.exec(rest))) {
      out += `<span class="tok t-img" data-s="${off + i}" data-e="${off + i + m[0].length}">${esc(m[0])}</span>`;
    } else if (ch === '[' && (m = /^\[([^\]]+)\]\(([^)]*)\)/.exec(rest))) {
      const inner = inline(m[1], off + i + 1);
      out += wrap('t-link', '[', inner, '](' + m[2] + ')', off + i, off + i + m[0].length);
    } else if ((ch === '*' || ch === '_') && rest[1] === ch &&
      (ch === '*' || i === 0 || !/\w/.test(s[i - 1])) &&
      (m = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest))) {
      out += wrap('t-bold', m[1], inline(m[2], off + i + 2), m[1], off + i, off + i + m[0].length);
    } else if (ch === '~' && (m = /^~~(?=\S)([\s\S]*?\S)~~/.exec(rest))) {
      out += wrap('t-strike', '~~', inline(m[1], off + i + 2), '~~', off + i, off + i + m[0].length);
    } else if ((ch === '*' || ch === '_') &&
      (ch === '*' || i === 0 || !/\w/.test(s[i - 1])) &&
      (m = /^(\*|_)(?=[^\s*_])([\s\S]*?[^\s*_])\1(?!\1)/.exec(rest))) {
      out += wrap('t-italic', m[1], inline(m[2], off + i + 1), m[1], off + i, off + i + m[0].length);
    } else if (ch === '<' && (sp = matchStyleSpan(rest)) && (m = [rest.slice(0, sp.len)])) {
      // 局部文字样式：编辑时标签永远隐藏，只显示带样式的文字本身（样式改动都走工具栏）
      const e = off + i + sp.len;
      out += `<span class="tok t-style" data-s="${off + i}" data-e="${e}" style="${esc(cleanStyle(sp.style))}"><span class="mk hid">${esc(sp.open)}</span>${inline(sp.inner, off + i + sp.open.length)}<span class="mk hid">${esc(sp.close)}</span></span>`;
    } else if (ch === '<' && (m = /^(<u>)([\s\S]*?)(<\/u>)/.exec(rest))) {
      out += wrap('t-u', m[1], inline(m[2], off + i + 3), m[3], off + i, off + i + m[0].length);
    } else if (ch === '$' && (m = /^\$(?!\s)((?:\\.|[^$\\\n])+?)\$(?!\d)/.exec(rest)) && !/\s$/.test(m[1])) {
      out += wrap('t-math', '$', esc(m[1]), '$', off + i, off + i + m[0].length);
    } else {
      out += esc(ch);
      i += 1;
      continue;
    }
    i += m[0].length;
  }
  return out;
}

function lineHTML(ln, off) {
  let cls = 'ln';
  let pre = '';
  let m;
  if ((m = /^(\s{0,3})(#{1,6})([ \t]+|$)/.exec(ln))) {
    cls += ' h h' + m[2].length;
    pre = m[0];
  } else if ((m = /^(\s{0,3}(?:>[ \t]?)+)/.exec(ln))) {
    cls += ' q';
    pre = m[0];
  } else if ((m = /^(\s*)([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/.exec(ln))) {
    cls += ' li';
    pre = m[0];
  }
  const head = pre ? `<span class="bm">${esc(pre)}</span>` : '';
  return `<span class="${cls}">${head}${inline(ln.slice(pre.length), off + pre.length)}</span>`;
}

export function liveHTML(raw, kindOf) {
  let html;
  if (isMonoRaw(raw, kindOf) || raw.length > 20000) {
    html = esc(raw);
  } else {
    const lines = raw.split('\n');
    let off = 0;
    html = '';
    lines.forEach((ln, i) => {
      html += lineHTML(ln, off) + (i < lines.length - 1 ? '\n' : '');
      off += ln.length + 1;
    });
  }
  if (raw.endsWith('\n')) html += '<br class="sent">';
  return html;
}

// ---------- 选区 <-> 字符偏移 ----------
function offsetOf(el, node, off) {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(node, off);
  return r.toString().length;
}

function locate(el, off) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n;
  let acc = 0;
  let last = null;
  while ((n = w.nextNode())) {
    const len = n.data.length;
    if (off <= acc + len) {
      // 偏移恰好落在以 "\n" 结尾的文本节点末尾：逻辑上光标在「下一行行首」，
      // 若仍停在这个节点末尾，WebKit 会把光标画在上一行行尾（cmd+回车 的 bug）。
      if (off === acc + len && len > 0 && n.data.endsWith('\n')) {
        const next = w.nextNode();
        if (next) return [next, 0];
        // 已是最后一个文本节点：落到末尾哨兵 <br> 之前，即最后那个空行
        const sent = el.querySelector(':scope > br.sent');
        if (sent) return [el, Array.prototype.indexOf.call(el.childNodes, sent)];
      }
      return [n, off - acc];
    }
    acc += len;
    last = n;
  }
  return last ? [last, last.data.length] : [el, 0];
}

/**
 * 光标紧跟在 "\n" 之后（pos 处于某一行的行首）时，返回自绘光标的矩形 {x,y,h}。
 * 折叠 Range 在这种位置上的 getClientRects 不可靠，所以分情况计算：
 *  1) 本行有字符：取首个字符的矩形；
 *  2) 本行是最后一个空行：取末尾哨兵 <br class="sent"> 的矩形；
 *  3) 本行是中间的空行：从上一个非空行往下推 N 个行高。
 */
function lineStartCaret(el, pos) {
  const text = el.textContent;
  const len = text.length;
  const cs = getComputedStyle(el);
  const fs = parseFloat(cs.fontSize) || 16;
  let lh = parseFloat(cs.lineHeight);
  if (!lh || isNaN(lh)) lh = fs * 1.5;
  const fh = fs * 1.2;

  if (pos < len && text[pos] !== '\n') {
    const [n1, o1] = locate(el, pos);
    const [n2, o2] = locate(el, pos + 1);
    const r = document.createRange();
    r.setStart(n1, o1);
    r.setEnd(n2, o2);
    const list = r.getClientRects();
    for (let i = 0; i < list.length; i++) {
      if (list[i].height > 0) return { x: list[i].left, y: list[i].top, h: list[i].height };
    }
    return null;
  }

  const fr = el.getBoundingClientRect();
  const padL = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0);
  const padT = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0);
  const padB = (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);

  if (pos === len) {
    const br = el.querySelector(':scope > br.sent');
    if (br) {
      const rc = br.getBoundingClientRect();
      if (rc.height > 0) return { x: rc.left, y: rc.top + (rc.height - fh) / 2, h: fh };
      // 哨兵没有矩形：它一定是最后一行，直接从底部往上推
      return { x: fr.left + padL, y: fr.bottom - padB - lh + (lh - fh) / 2, h: fh };
    }
  }

  // 中间的空行：找到上方最近的非空行，在它下面再往下推
  let j = pos - 1; // text[j] === '\n'，上一行的结尾
  let gap = 0; // 夹在中间的空行数
  while (j > 0 && text[j - 1] === '\n') { gap++; j--; }
  if (j === 0) {
    // 文档开头全是空行
    return { x: fr.left + padL, y: fr.top + padT + pos * lh + (lh - fh) / 2, h: fh };
  }
  const [a1, a2] = locate(el, j - 1);
  const [b1, b2] = locate(el, j);
  const r = document.createRange();
  r.setStart(a1, a2);
  r.setEnd(b1, b2);
  const list = r.getClientRects();
  for (let i = list.length - 1; i >= 0; i--) {
    const rc = list[i];
    if (rc.height > 0) {
      const lineBottom = rc.bottom + Math.max(0, (lh - rc.height) / 2);
      return { x: fr.left + padL, y: lineBottom + gap * lh + (lh - fh) / 2, h: fh };
    }
  }
  return null;
}

function getSel(el) {
  const s = window.getSelection();
  if (s && s.rangeCount && el.contains(s.anchorNode) && el.contains(s.focusNode)) {
    const r = s.getRangeAt(0);
    const a = offsetOf(el, r.startContainer, r.startOffset);
    const b = offsetOf(el, r.endContainer, r.endOffset);
    el._sel = [a, b];
    return el._sel;
  }
  return el._sel;
}

function updateOn(el, a, b) {
  el.querySelectorAll('.tok').forEach((t) => {
    const s = Number(t.dataset.s);
    const e = Number(t.dataset.e);
    t.classList.toggle('on', s <= b && e >= a);
  });
}

function setSel(el, a, b) {
  const len = el.textContent.length;
  a = Math.max(0, Math.min(a, len));
  b = Math.max(a, Math.min(b, len));
  el._sel = [a, b];
  updateOn(el, a, b);
  const [n1, o1] = locate(el, a);
  const [n2, o2] = locate(el, b);
  const r = document.createRange();
  r.setStart(n1, o1);
  r.setEnd(n2, o2);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

function render(el, raw, kindOf) {
  const html = liveHTML(raw, kindOf);
  el.classList.toggle('mono', isMonoRaw(raw, kindOf));
  if (el.innerHTML !== html) el.innerHTML = html;
}

/** 创建一个 contenteditable 字段，并给它挂上与 <textarea> 相同的最小接口。 */
export function createField(raw, kindOf) {
  const el = document.createElement('div');
  el.className = 'src';
  el.contentEditable = 'plaintext-only';
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.spellcheck = false;
  el.setAttribute('autocapitalize', 'off');
  el.setAttribute('autocorrect', 'off');
  el.isCE = true;
  el._sel = [0, 0];
  el._comp = false;

  Object.defineProperties(el, {
    value: {
      get() { return el.textContent; },
      set(v) { render(el, String(v), kindOf); },
    },
    selectionStart: { get() { return getSel(el)[0]; } },
    selectionEnd: { get() { return getSel(el)[1]; } },
  });
  el.setSelectionRange = (a, b) => setSel(el, a, b == null ? a : b);
  el.setRangeText = (text, start, end, mode) => {
    const v = el.textContent;
    const [ca, cb] = getSel(el);
    if (start == null) { start = ca; end = cb; }
    if (end == null) end = start;
    const nv = v.slice(0, start) + text + v.slice(end);
    render(el, nv, kindOf);
    const delta = text.length - (end - start);
    const adj = (p) => (p >= end ? p + delta : p > start ? start : p);
    let a;
    let b;
    if (mode === 'end') { a = b = start + text.length; }
    else if (mode === 'select') { a = start; b = start + text.length; }
    else if (mode === 'start') { a = b = start; }
    else { a = adj(ca); b = adj(cb); }
    setSel(el, a, b);
  };

  const rehighlight = () => {
    const [a, b] = getSel(el);
    const before = el.innerHTML;
    render(el, el.textContent, kindOf);
    if (el.innerHTML !== before) setSel(el, a, b);
    else updateOn(el, a, b);
  };
  // 先于编辑器自己的 input 监听器执行
  el.addEventListener('input', () => { if (!el._comp) rehighlight(); });
  el.addEventListener('compositionstart', () => { el._comp = true; });
  el.addEventListener('compositionend', () => { el._comp = false; rehighlight(); });

  render(el, raw, kindOf);
  return el;
}

// 光标移动时刷新标记的显隐
document.addEventListener('selectionchange', () => {
  const ae = document.activeElement;
  if (!ae || !ae.isCE) return;
  const [a, b] = getSel(ae);
  updateOn(ae, a, b);
});

/** 字段内某字符偏移相对字段顶部的 y。 */
export function fieldCaretTop(el, pos) {
  const pr = probeAt(el, pos);
  if (pr) return pr.y - el.getBoundingClientRect().top - Math.max(0, (pr.lh - pr.h) / 2);
  const top = el.getBoundingClientRect().top;
  const len = el.textContent.length;
  pos = Math.max(0, Math.min(pos, len));
  const tryRange = (a, b, useBottom) => {
    const [n1, o1] = locate(el, a);
    const [n2, o2] = locate(el, b);
    const r = document.createRange();
    r.setStart(n1, o1);
    r.setEnd(n2, o2);
    const rects = r.getClientRects();
    if (!rects.length) return null;
    const rc = rects[useBottom ? rects.length - 1 : 0];
    if (!rc.height) return null;
    // 返回「行盒」顶部（而不是文字内容区顶部），这样空行与有文字的行基准一致，
    // 打字机模式下第一次输入时不会再向上跳一下
    const pe = n1.nodeType === 1 ? n1 : n1.parentElement;
    let lh = pe ? parseFloat(getComputedStyle(pe).lineHeight) : NaN;
    if (!lh || isNaN(lh)) lh = rc.height;
    return rc.top - top - Math.max(0, (lh - rc.height) / 2);
  };
  const text = el.textContent;
  const afterNl = pos > 0 && text[pos - 1] === '\n';
  let y = null;
  if (afterNl) {
    // 紧跟在换行之后：折叠 Range 会落在上一行行尾，改按下一行行首来量
    if (pos < len && text[pos] !== '\n') {
      y = tryRange(pos, pos + 1, false);
    } else {
      const c = lineStartCaret(el, pos);
      if (c) {
        let lh = parseFloat(getComputedStyle(el).lineHeight);
        if (!lh || isNaN(lh)) lh = c.h;
        y = c.y - top - Math.max(0, (lh - c.h) / 2);
      }
    }
  }
  if (y == null && !afterNl) y = tryRange(pos, pos, false);
  if (y == null && pos > 0 && !afterNl) y = tryRange(pos - 1, pos, true);
  if (y == null && pos < len) y = tryRange(pos, pos + 1, false);
  return y == null ? 0 : y;
}

// ============================================================
// 行位置判断：给 ↑ / ↓ 决定“是否要跳到相邻块”用。
// 不再用像素估算：只要光标之前（之后）还有换行，就一定不在首（末）行，交给浏览器原生处理；
// 只有同一物理行内才用“非折叠 Range”（WebKit 下比折叠 Range 可靠）比较视觉行。
// ============================================================
function charTop(el, i) {
  const [n1, o1] = locate(el, i);
  const [n2, o2] = locate(el, i + 1);
  const r = document.createRange();
  r.setStart(n1, o1);
  r.setEnd(n2, o2);
  const list = r.getClientRects();
  for (let k = 0; k < list.length; k++) if (list[k].height > 0) return list[k].top;
  return null;
}

export function onFirstLine(el, pos) {
  const text = el.textContent;
  if (pos <= 0) return true;
  if (text.lastIndexOf('\n', pos - 1) !== -1) return false;
  const a = charTop(el, pos - 1);
  const b = charTop(el, 0);
  if (a == null || b == null) return true;
  return Math.abs(a - b) < 2;
}

export function onLastLine(el, pos) {
  const text = el.textContent;
  const len = text.length;
  if (pos >= len) return true;
  if (text.indexOf('\n', pos) !== -1) return false;
  const a = charTop(el, pos);
  const b = charTop(el, len - 1);
  if (a == null || b == null) return true;
  return Math.abs(a - b) < 2;
}

// ============================================================
// 自绘光标
// WebKit 的原生光标会占满整个行盒：行高一大就又长又贴着行顶；多行时（尤其折行 / 空行）高度和位置还会出错。
// 做法：克隆当前字段（排版与原字段完全一致），在副本的光标位置插入一个零宽探针并量它的矩形——
// 探针高度 = 文字高度，天然垂直居中于行盒；空行、折行、标题大字号都准确。
// 副本只存在于量取的瞬间，不碰真实 DOM，也不会影响输入法。
// ============================================================
function probeAt(el, pos) {
  if (!el || !el.parentNode) return null;
  const fr = el.getBoundingClientRect();
  const clone = el.cloneNode(true);
  clone.removeAttribute('contenteditable');
  clone.removeAttribute('id');
  clone.setAttribute('aria-hidden', 'true');
  const cs = clone.style;
  cs.position = 'fixed';
  cs.left = fr.left + 'px';
  cs.top = fr.top + 'px';
  cs.width = fr.width + 'px';
  cs.boxSizing = 'border-box';
  cs.margin = '0';
  cs.visibility = 'hidden';
  cs.pointerEvents = 'none';
  cs.zIndex = '-1';
  el.parentNode.insertBefore(clone, el.nextSibling);
  try {
    pos = Math.max(0, Math.min(pos, clone.textContent.length));
    const [n, o] = locate(clone, pos);
    const probe = document.createElement('span');
    probe.textContent = '\u200b';
    const r = document.createRange();
    r.setStart(n, o);
    r.collapse(true);
    // 位置恰好落在被隐藏的样式标签文字里：挪到标签边缘（量不到 display:none 里的东西）
    const hostEl = n.nodeType === 3 ? n.parentElement : n;
    const hid = hostEl && hostEl.closest ? hostEl.closest('.mk.hid') : null;
    if (hid) {
      const atEnd = n.nodeType === 3 ? o >= n.data.length : o > 0;
      if (atEnd) r.setStartAfter(hid);
      else r.setStartBefore(hid);
      r.collapse(true);
    }
    r.insertNode(probe);
    let rc = null;
    const list = probe.getClientRects();
    for (let i = 0; i < list.length; i++) if (list[i].height > 0) { rc = list[i]; break; }
    if (!rc) {
      const b = probe.getBoundingClientRect();
      if (b.height > 0) rc = b;
    }
    if (!rc) return null;
    const pcs = getComputedStyle(probe);
    const fs = parseFloat(pcs.fontSize) || 16;
    let lh = parseFloat(pcs.lineHeight);
    if (!lh || isNaN(lh)) lh = fs * 1.5;
    return { x: rc.left, y: rc.top, h: rc.height, lh };
  } catch (e) {
    return null;
  } finally {
    clone.remove();
  }
}

let caretDiv = null;
let caretRaf = 0;

function caretEl() {
  if (!caretDiv) {
    caretDiv = document.createElement('div');
    caretDiv.className = 'live-caret';
    caretDiv.hidden = true;
    document.body.appendChild(caretDiv);
  }
  return caretDiv;
}

function updateCaret() {
  caretRaf = 0;
  const d = caretEl();
  const ae = document.activeElement;
  const sel = window.getSelection();
  if (!ae || !ae.isCE || !sel || !sel.rangeCount || !sel.isCollapsed || !ae.contains(sel.anchorNode)) {
    d.hidden = true;
    return;
  }
  const [a] = getSel(ae);
  const c = probeAt(ae, a);
  if (!c) {
    // 量不出来时退回系统光标，宁可难看也不能没有光标
    d.hidden = true;
    ae.style.caretColor = 'var(--accent)';
    return;
  }
  ae.style.caretColor = '';
  d.hidden = false;
  d.style.left = c.x + 'px';
  d.style.top = c.y + 'px';
  d.style.height = c.h + 'px';
  // 每次移动都重新开始闪烁，保证打字时光标常亮
  d.style.animation = 'none';
  void d.offsetWidth;
  d.style.animation = '';
}

export function scheduleCaret() {
  if (!caretRaf) caretRaf = requestAnimationFrame(updateCaret);
}
['selectionchange', 'input', 'keyup', 'focusin', 'focusout', 'compositionupdate', 'compositionend']
  .forEach((ev) => document.addEventListener(ev, scheduleCaret, true));
document.addEventListener('scroll', scheduleCaret, true);
window.addEventListener('resize', scheduleCaret);
