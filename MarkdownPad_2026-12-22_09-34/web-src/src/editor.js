// 编辑器主体：块级所见即所得（点击块 = 显示该块源码，离开后渲染）、源码模式、分屏模式。
import css from './styles.css';
import { createField, fieldCaretTop, onFirstLine, onLastLine } from './live.js';
import { initFormatBar, setFormatBarVisible, setFormatBarInset, focusFormatBar, setFontList } from './textstyle.js';
import { transformTyporaCss } from './typora.js';
import {
  esc, lexDoc, lexBlock, emptyBlock, trimEndNL, joinBlocks, blockHTML, defsOf, outlineOf,
  computeStats, formatTable,
} from './markdown.js';

const HOST = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.bridge);
// 静态节点只在启动时取一次并缓存：文档里的标题会生成 id（如 “# Source”、“# Preview”），
// 如果每次都 getElementById，会取到标题而不是真正的容器。
const _els = {};
const $ = (id) => {
  const c = _els[id];
  if (c && c.isConnected) return c;
  return (_els[id] = document.getElementById(id));
};
['app', 'editor', 'source', 'preview', 'pane-wysiwyg', 'pane-source', 'pane-preview', 'findbar'].forEach($);

function post(msg) {
  if (HOST) {
    try { window.webkit.messageHandlers.bridge.postMessage(msg); } catch (e) { /* ignore */ }
  } else {
    (window.__outbox = window.__outbox || []).push(msg);
  }
}

const S = {
  blocks: [],
  lead: '',
  active: -1,
  ta: null,
  lastActive: 0,
  mode: 'wysiwyg',
  baseDir: '',
  opts: { theme: 'auto', focus: false, typewriter: false },
  history: [],
  hIdx: -1,
  loading: false,
  imgId: 0,
  pendingImgs: new Map(),
  find: { cursor: 0 },
};

// 注入样式（与导出 HTML 共用同一份 CSS）
const TYPO_M = /\/\* @@TYPO-START \*\/([\s\S]*?)\/\* @@TYPO-END \*\//.exec(css);
const CSS_BASE = TYPO_M ? css.replace(TYPO_M[0], '') : css;
const CSS_TYPO = TYPO_M ? TYPO_M[1] : '';
(function injectCss() {
  const st = document.createElement('style');
  st.id = 'app-css';
  st.textContent = CSS_BASE;
  document.head.appendChild(st);
  const ty = document.createElement('style');
  ty.id = 'app-typo';
  ty.textContent = CSS_TYPO;
  document.head.appendChild(ty);
})();

// ============================================================
// 通用工具
// ============================================================
function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

const mirrorProps = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textTransform',
  'wordSpacing', 'textIndent', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth',
  'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'tabSize', 'boxSizing'];

/** textarea 内某个位置相对 textarea 顶部的 y（用镜像 div 测量，能处理自动换行）。 */
function caretTop(ta, pos) {
  if (ta.isCE) return fieldCaretTop(ta, pos);
  const cs = getComputedStyle(ta);
  const m = document.createElement('div');
  mirrorProps.forEach((p) => { m.style[p] = cs[p]; });
  m.style.position = 'absolute';
  m.style.visibility = 'hidden';
  m.style.top = '0';
  m.style.left = '-9999px';
  m.style.whiteSpace = 'pre-wrap';
  m.style.overflowWrap = 'break-word';
  m.style.width = ta.offsetWidth + 'px';
  m.textContent = ta.value.slice(0, pos);
  const sp = document.createElement('span');
  sp.textContent = '​';
  m.appendChild(sp);
  document.body.appendChild(m);
  const top = sp.offsetTop;
  m.remove();
  return top;
}
function lineHeightOf(ta) {
  const cs = getComputedStyle(ta);
  return parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6;
}
function fit(ta) {
  if (ta.isCE) return;
  const pane = ta.closest('.pane');
  const st = pane ? pane.scrollTop : 0;
  ta.style.height = '0px';
  ta.style.height = ta.scrollHeight + 'px';
  if (pane) pane.scrollTop = st;
}

function kindOf(raw) {
  const first = raw.split('\n', 1)[0];
  if (/^\s{0,3}#{1,6}(\s|$)/.test(first)) return 'heading';
  if (/^\s{0,3}(```|~~~)/.test(first)) return 'fence';
  if (/^\s{0,3}\$\$/.test(first)) return 'math';
  if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(first)) return 'hr';
  if (/^\s{0,3}>/.test(first)) return 'quote';
  if (/^\s*([-*+]|\d{1,9}[.)])(\s|$)/.test(first)) return 'list';
  if (/^\s*\|/.test(first)) return 'table';
  if (/^\s{0,3}<(?!\/?(?:span|u|mark|sub|sup|b|i|em|strong|a|code|kbd|del|ins|small|font|br)\b)[a-zA-Z!/]/.test(first)) return 'html';
  return 'paragraph';
}

// ============================================================
// 渲染
// ============================================================
function resolveSrc(s) {
  if (!s) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//') || s.startsWith('#')) return s;
  if (s.startsWith('/')) {
    let p = s;
    try { p = decodeURI(s); } catch (e) { /* 路径里有字面量 %，按原样处理 */ }
    return 'file://' + encodeURI(p);
  }
  if (!S.baseDir) return s;
  try { return new URL(s, S.baseDir).href; } catch (e) { return s; }
}

function postRender(root) {
  root.querySelectorAll('img').forEach((img) => {
    const s = img.getAttribute('src') || '';
    const r = resolveSrc(s);
    if (r !== s) img.setAttribute('src', r);
  });
  root.querySelectorAll('input[type=checkbox]').forEach((cb) => {
    cb.disabled = false;
    const li = cb.closest('li');
    if (li) li.classList.add('task-list-item');
  });
  renderMermaids(root);
}

function fillNode(sec, i) {
  const b = S.blocks[i];
  sec.dataset.i = String(i);
  sec.dataset.type = b.type;
  if (i === S.active) {
    sec.classList.add('active');
    sec.textContent = '';
    const ta = createField(b.raw, kindOf);
    ta.addEventListener('input', onActiveInput);
    ta.addEventListener('keydown', onActiveKeydown);
    ta.addEventListener('paste', onPaste);
    sec.appendChild(ta);
    S.ta = ta;
  } else {
    sec.classList.remove('active');
    sec.innerHTML = blockHTML(b);
    postRender(sec);
  }
}

function renderAll() {
  const root = $('editor');
  const frag = document.createDocumentFragment();
  S.ta = null;
  S.blocks.forEach((b, i) => {
    const sec = document.createElement('section');
    sec.className = 'blk';
    fillNode(sec, i);
    frag.appendChild(sec);
  });
  root.replaceChildren(frag);
}

function refreshNode(i) {
  const root = $('editor');
  const sec = root.children[i];
  if (sec) fillNode(sec, i);
}

function placeCaret(caret) {
  const ta = S.ta;
  if (!ta) return;
  fit(ta);
  ta.focus({ preventScroll: true });
  const len = ta.value.length;
  let p = caret === 'start' ? 0 : caret === 'end' || caret == null ? len : clamp(caret, 0, len);
  ta.setSelectionRange(p, p);
  ensureVisible(ta);
}

function ensureVisible(ta) {
  const pane = ta.closest('.pane');
  if (!pane) return;
  if (document.body.classList.contains('typewriter')) { centerCaret(); return; }
  const lh = lineHeightOf(ta);
  const y = ta.getBoundingClientRect().top + caretTop(ta, ta.selectionStart);
  const pr = pane.getBoundingClientRect();
  if (y < pr.top + 24) pane.scrollTop -= pr.top + 24 - y;
  else if (y + lh > pr.bottom - 24) pane.scrollTop += y + lh - (pr.bottom - 24);
}

function centerCaret() {
  const ta = S.ta;
  if (!ta || S.mode !== 'wysiwyg') return;
  const pane = ta.closest('.pane');
  const lh = lineHeightOf(ta);
  const y = ta.getBoundingClientRect().top - pane.getBoundingClientRect().top + caretTop(ta, ta.selectionStart) + lh / 2;
  const delta = y - pane.clientHeight / 2;
  if (Math.abs(delta) > 4) pane.scrollTop += delta;
}

// ============================================================
// 块的激活 / 提交 / 拼接
// ============================================================
/** 结束当前块编辑，把文本写回块模型。返回后续块下标的位移量。 */
function commitActive() {
  const a = S.active;
  if (a < 0) return 0;
  const b = S.blocks[a];
  const ta = S.ta;
  S.active = -1;
  S.ta = null;
  // 样式文字被删光后会留下看不见的空 <span>，离开该块时一并清掉
  let raw = trimEndNL(ta ? ta.value : b.raw).replace(/^\n+/, '').replace(/<span style="[^"]*"><\/span>/g, '');
  if (raw === '') {
    // 空块保留为空白段落（一对一的空行），不再被吞掉
    b.raw = ''; b.type = 'paragraph'; b.token = null; b.html = null; b.committed = ''; b.sep = '\n';
    return 0;
  }
  if (kindOf(raw) === 'table') raw = formatTable(raw);
  if (raw === b.committed) { b.raw = raw; return 0; }
  const nb = lexBlock(raw, defsOf(S.blocks));
  S.blocks.splice(a, 1, ...nb);
  return nb.length - 1;
}

/**
 * 用 raws 替换 [start, start+count) 的块，并激活 raws[activeIdx] 对应的块。
 * 调用时 S.active 必须为 -1 或落在被替换范围内。
 */
function spliceRaw(start, count, raws, activeIdx, caret) {
  flushSnapshot();
  S.active = -1;
  S.ta = null;
  const defs = defsOf(S.blocks);
  const groups = raws.map((r) => (r === '' ? [emptyBlock()] : lexBlock(r, defs)));
  let idx = start;
  for (let g = 0; g < activeIdx; g++) idx += groups[g].length;
  S.blocks.splice(start, count, ...groups.flat());
  if (!S.blocks.length) S.blocks.push(emptyBlock());
  S.active = clamp(idx, 0, S.blocks.length - 1);
  S.lastActive = S.active;
  renderAll();
  placeCaret(caret);
  afterStructureChange();
}

function afterStructureChange() {
  pushSnapshot();
  scheduleChange(true);
}

function activate(i, caret) {
  if (S.mode !== 'wysiwyg') return;
  if (i === S.active) { placeCaret(caret); return; }
  const prev = S.active;
  let shift = 0;
  let changed = false;
  if (prev >= 0) {
    const before = getMarkdownRaw();
    shift = commitActive();
    changed = before !== getMarkdownRaw();
    if (i > prev) i += shift;
  }
  i = clamp(i, 0, S.blocks.length - 1);
  S.active = i;
  S.lastActive = i;
  if (shift !== 0) renderAll();
  else {
    if (prev >= 0) refreshNode(prev);
    refreshNode(i);
  }
  placeCaret(caret);
  if (changed || shift !== 0) afterStructureChange();
}

function deactivate() {
  if (S.active < 0) return;
  const shift = commitActive();
  if (shift !== 0) renderAll();
  else refreshNode(S.lastActive);
  afterStructureChange();
  if (S.mode === 'wysiwyg' && document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

// ============================================================
// 文档读写
// ============================================================
function getMarkdownRaw() {
  return joinBlocks(S.blocks, S.lead).text;
}
function getMarkdown() {
  if (S.mode !== 'wysiwyg') return $('source').value;
  return getMarkdownRaw();
}

function loadText(text, o = {}) {
  const d = lexDoc(text);
  S.blocks = d.blocks;
  S.lead = d.lead;
  if (!S.blocks.length) S.blocks.push(emptyBlock());
  S.active = -1;
  S.ta = null;
  S.lastActive = clamp(S.lastActive, 0, S.blocks.length - 1);
  if (S.mode === 'wysiwyg') {
    renderAll();
    if (o.caretOffset != null) activateAtOffset(o.caretOffset);
  } else {
    $('source').value = text;
    renderPreview();
  }
  emitOutline();
}

function activateAtOffset(off) {
  const { starts } = joinBlocks(S.blocks, S.lead);
  let idx = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= off) idx = i;
  const local = off - starts[idx];
  S.active = idx;
  S.lastActive = idx;
  refreshNode(idx);
  placeCaret(clamp(local, 0, S.blocks[idx].raw.length));
}

function caretOffset() {
  if (S.mode !== 'wysiwyg') return $('source').selectionStart;
  if (S.active < 0 || !S.ta) return 0;
  const { starts } = joinBlocks(S.blocks, S.lead);
  return starts[S.active] + S.ta.selectionStart;
}

// ---- 变更通知 ----
let changeTimer = null;
let metaTimer = null;
function scheduleChange(now) {
  clearTimeout(changeTimer);
  if (now) { flushChange(); return; }
  changeTimer = setTimeout(flushChange, 100);
}
function flushChange() {
  clearTimeout(changeTimer);
  changeTimer = null;
  if (S.loading) return;
  post({ type: 'change', markdown: getMarkdown() });
  clearTimeout(metaTimer);
  metaTimer = setTimeout(emitMeta, 250);
}
function emitMeta() {
  emitOutline();
  const st = computeStats(getMarkdown());
  post({ type: 'stats', words: st.words, chars: st.chars });
}
function emitOutline() {
  curHeading = -2;
  scheduleHeading();
  let items;
  if (S.mode === 'wysiwyg') {
    const { starts } = joinBlocks(S.blocks, S.lead);
    items = outlineOf(S.blocks, starts);
  } else {
    const d = lexDoc($('source').value);
    const { starts } = joinBlocks(d.blocks, d.lead);
    items = outlineOf(d.blocks, starts);
  }
  post({ type: 'outline', items });
}

// ---- 历史（文档级撤销 / 重做） ----
let snapTimer = null;
function pushSnapshot() {
  clearTimeout(snapTimer);
  snapTimer = null;
  const text = getMarkdown();
  const top = S.history[S.hIdx];
  if (top && top.text === text) return;
  S.history = S.history.slice(0, S.hIdx + 1);
  S.history.push({ text, caret: caretOffset() });
  if (S.history.length > 300) S.history.shift();
  S.hIdx = S.history.length - 1;
}
function scheduleSnapshot() {
  clearTimeout(snapTimer);
  snapTimer = setTimeout(pushSnapshot, 500);
}
function flushSnapshot() {
  if (snapTimer) pushSnapshot();
}
function resetHistory() {
  clearTimeout(snapTimer);
  snapTimer = null;
  S.history = [{ text: getMarkdown(), caret: 0 }];
  S.hIdx = 0;
}
function restoreSnapshot(h) {
  S.loading = true;
  if (S.mode === 'wysiwyg') loadText(h.text, { caretOffset: h.caret });
  else {
    $('source').value = h.text;
    renderPreview();
    $('source').setSelectionRange(h.caret, h.caret);
  }
  S.loading = false;
  scheduleChange(true);
}
function undo() {
  flushSnapshot();
  if (S.hIdx <= 0) return;
  S.hIdx--;
  restoreSnapshot(S.history[S.hIdx]);
}
function redo() {
  flushSnapshot();
  if (S.hIdx >= S.history.length - 1) return;
  S.hIdx++;
  restoreSnapshot(S.history[S.hIdx]);
}

// ============================================================
// 活动块的输入 / 键盘
// ============================================================
function onActiveInput() {
  const b = S.blocks[S.active];
  if (!b || !S.ta) return;
  b.raw = S.ta.value;
  fit(S.ta);
  scheduleChange(false);
  scheduleSnapshot();
  if (document.body.classList.contains('typewriter')) centerCaret();
  else ensureVisible(S.ta);
}

function setTA(ta, value, a, b) {
  ta.value = value;
  ta.setSelectionRange(a, b == null ? a : b);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function insertText(ta, text) {
  ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

const LIST_RE = /^(\s*)([-*+]|(\d{1,9})([.)]))(\s+)(\[[ xX]\]\s+)?/;

function isClosedBlock(v, kind) {
  const lines = v.split('\n');
  if (kind === 'fence') {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[0]);
    if (!m || lines.length < 2) return false;
    const last = lines[lines.length - 1].trim();
    return last.startsWith(m[1][0].repeat(m[1].length)) && /^(`+|~+)$/.test(last);
  }
  const t = v.trim();
  return t.length >= 4 && /^\$\$[\s\S]*\$\$$/.test(t) && t !== '$$';
}

function exitBlockAround(ta, ls, le) {
  const v = ta.value;
  const before = v.slice(0, ls).replace(/\s+$/, '');
  const after = v.slice(le).replace(/^\n+/, '');
  const a = S.active;
  if (before === '' && after === '') spliceRaw(a, 1, [''], 0, 0);
  else if (after.trim() === '') spliceRaw(a, 1, before === '' ? [''] : [before, ''], before === '' ? 0 : 1, 0);
  else spliceRaw(a, 1, before === '' ? ['', after] : [before, '', after], before === '' ? 0 : 1, 0);
}

function handleEnter(ta) {
  const v = ta.value;
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const a = S.active;
  const blk = S.blocks[a];
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  let le = v.indexOf('\n', s);
  if (le < 0) le = v.length;
  const line = v.slice(ls, le);
  const kind = blk && blk.type === 'frontmatter' ? 'raw' : kindOf(v);
  const newBlockAfter = () => spliceRaw(a, 1, [trimEndNL(v), ''], 1, 0);

  if (kind === 'fence' || kind === 'math') {
    if (!isClosedBlock(v, kind)) {
      if (v.indexOf('\n') === -1 && s === v.length) {
        const f = kind === 'fence' ? /^\s{0,3}(`{3,}|~{3,})/.exec(v)[1] : '$$';
        setTA(ta, v + '\n\n' + f, v.length + 1);
        return;
      }
      insertText(ta, '\n' + (/^\s*/.exec(line)[0]));
      return;
    }
    if (v.slice(e).trim() === '') newBlockAfter();
    else insertText(ta, '\n');
    return;
  }

  if (kind === 'list') {
    const m = LIST_RE.exec(line);
    if (m && s >= ls + m[0].length) {
      const after = line.slice(m[0].length);
      if (after.trim() === '') {
        if (m[1].length > 0) {
          const unit = Math.min(m[1].length, 4);
          const nv = v.slice(0, ls) + line.slice(unit) + v.slice(le);
          setTA(ta, nv, s - unit);
        } else exitBlockAround(ta, ls, le);
        return;
      }
      const marker = m[3] ? parseInt(m[3], 10) + 1 + m[4] : m[2];
      const task = m[6] ? '[ ] ' : '';
      insertText(ta, '\n' + m[1] + marker + m[5] + task);
      return;
    }
    insertText(ta, '\n' + (/^\s*/.exec(line)[0]));
    return;
  }

  if (kind === 'quote') {
    const qm = /^(\s{0,3}(?:>\s?)+)/.exec(line);
    if (qm) {
      if (line.slice(qm[0].length).trim() === '') exitBlockAround(ta, ls, le);
      else insertText(ta, '\n' + (qm[1].endsWith(' ') ? qm[1] : qm[1] + ' '));
      return;
    }
    insertText(ta, '\n');
    return;
  }

  if (kind === 'table') {
    if (line.trim() === '') { exitBlockAround(ta, ls, le); return; }
    let cols = splitCols(line);
    const row = '|' + '   |'.repeat(Math.max(cols, 1));
    const nv = v.slice(0, le) + '\n' + row + v.slice(le);
    setTA(ta, nv, le + 3);
    return;
  }

  if (kind === 'html' || kind === 'raw') {
    if (s === v.length && v.endsWith('\n')) newBlockAfter();
    else insertText(ta, '\n');
    return;
  }

  // 段落 / 标题 / 分割线：在光标处拆成两个块
  const before = v.slice(0, s).replace(/\s+$/, '');
  const after = v.slice(e).replace(/^\s+/, '');
  if (before === '' && after === '') { spliceRaw(a, 1, ['', ''], 1, 0); return; }
  if (before === '') spliceRaw(a, 1, ['', after], 1, 0);
  else spliceRaw(a, 1, [before, after], 1, 0);
}

function splitCols(line) {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').length;
}

function handleBackspaceAtStart(ta) {
  const v = ta.value;
  const a = S.active;
  const kind = kindOf(v);
  if (v === '') {
    if (S.blocks.length <= 1) return;
    if (a > 0) spliceRaw(a - 1, 2, [S.blocks[a - 1].raw], 0, 'end');
    else spliceRaw(0, 2, [S.blocks[1].raw], 0, 0);
    return;
  }
  if (kind === 'heading') { setTA(ta, v.replace(/^(\s{0,3})#{1,6}[ \t]*/, ''), 0); return; }
  if (kind === 'list') { setTA(ta, v.replace(/^(\s*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, ''), 0); return; }
  if (kind === 'quote') { setTA(ta, v.replace(/^\s{0,3}>[ \t]?/, ''), 0); return; }
  if (kind === 'paragraph' && a > 0) {
    const prev = S.blocks[a - 1];
    if (prev.raw === '') { spliceRaw(a - 1, 2, [v], 0, 0); return; }
    if (kindOf(prev.raw) === 'paragraph' && prev.type === 'paragraph') {
      spliceRaw(a - 1, 2, [prev.raw + v], 0, prev.raw.length);
      return;
    }
    activate(a - 1, 'end');
  }
}

function tableTab(ta, back) {
  const v = ta.value;
  const s = ta.selectionStart;
  if (!back) {
    let i = v.indexOf('|', s);
    if (i < 0) return;
    const nextCh = v[i + 1];
    if (nextCh === undefined || nextCh === '\n') {
      const nl = v.indexOf('\n', i);
      if (nl < 0) {
        const cols = splitCols(v.slice(v.lastIndexOf('\n') + 1));
        const row = '\n|' + '   |'.repeat(Math.max(cols, 1));
        setTA(ta, v + row, v.length + 3);
      } else {
        let j = v.indexOf('|', nl + 1);
        if (j < 0) return;
        ta.setSelectionRange(j + 2 <= v.length ? j + 2 : j + 1, j + 2 <= v.length ? j + 2 : j + 1);
      }
      return;
    }
    const p = Math.min(i + 2, v.length);
    ta.setSelectionRange(p, p);
  } else {
    const ls = v.lastIndexOf('\n', s - 1) + 1;
    const cur = v.lastIndexOf('|', Math.max(s - 1, 0));
    let i = cur >= ls ? v.lastIndexOf('|', cur - 1) : cur;
    if (i < ls) {
      const pls = v.lastIndexOf('\n', ls - 2) + 1;
      if (ls === 0) return;
      i = v.lastIndexOf('|', ls - 2);
      if (i < pls) return;
      i = v.lastIndexOf('|', i - 1);
      if (i < pls) return;
    }
    const p = Math.min(i + 2, v.length);
    ta.setSelectionRange(p, p);
  }
}

const WRAP_KEYS = { '(': ')', '[': ']', '{': '}', '`': '`', '*': '*', '_': '_', '~': '~', '$': '$', '"': '"', "'": "'" };
const AUTO_PAIR = { '(': ')', '[': ']', '{': '}' };

function onActiveKeydown(ev) {
  if (ev.isComposing || ev.keyCode === 229) return;
  const ta = S.ta;
  if (!ta) return;
  const v = ta.value;
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const mod = ev.metaKey || ev.ctrlKey;
  const a = S.active;
  const plain = !mod && !ev.altKey && !ev.shiftKey;

  if (ev.key === 'Escape') { ev.preventDefault(); deactivate(); return; }

  if (ev.key === 'Enter' && !mod && !ev.shiftKey && !ev.altKey) {
    ev.preventDefault();
    handleEnter(ta);
    return;
  }

  if (ev.key === 'Enter' && (mod || ev.shiftKey) && !ev.altKey) {
    ev.preventDefault();
    insertText(ta, '\n');
    return;
  }

  if (ev.key === 'Backspace' && plain && s === 0 && e === 0) {
    ev.preventDefault();
    handleBackspaceAtStart(ta);
    return;
  }
  if (ev.key === 'Backspace' && plain && s === e && s > 0 && AUTO_PAIR[v[s - 1]] && v[s] === AUTO_PAIR[v[s - 1]]) {
    ev.preventDefault();
    ta.setSelectionRange(s - 1, s + 1);
    insertText(ta, '');
    return;
  }

  if (ev.key === 'ArrowUp' && plain && s === e) {
    if (a > 0 && onFirstLine(ta, s)) { ev.preventDefault(); activate(a - 1, 'end'); }
    return;
  }
  if (ev.key === 'ArrowDown' && plain && s === e) {
    if (a < S.blocks.length - 1 && onLastLine(ta, s)) { ev.preventDefault(); activate(a + 1, 'start'); }
    return;
  }
  if (ev.key === 'ArrowLeft' && plain && s === 0 && e === 0 && a > 0) { ev.preventDefault(); activate(a - 1, 'end'); return; }
  if (ev.key === 'ArrowRight' && plain && s === v.length && e === v.length && a < S.blocks.length - 1) { ev.preventDefault(); activate(a + 1, 'start'); return; }

  if (ev.key === 'Tab' && !mod && !ev.altKey) {
    ev.preventDefault();
    handleTab(ta, ev.shiftKey);
    return;
  }

  // 选中文本时输入成对符号 -> 包裹
  if (!mod && !ev.altKey && s !== e && WRAP_KEYS[ev.key]) {
    ev.preventDefault();
    const sel = v.slice(s, e);
    const close = WRAP_KEYS[ev.key];
    ta.setRangeText(ev.key + sel + close, s, e, 'preserve');
    ta.setSelectionRange(s + 1, e + 1);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  // 自动补全括号
  if (!mod && !ev.altKey && s === e && AUTO_PAIR[ev.key] && (s >= v.length || /[\s)\]}，。、；：！？]/.test(v[s]))) {
    ev.preventDefault();
    ta.setRangeText(ev.key + AUTO_PAIR[ev.key], s, e, 'preserve');
    ta.setSelectionRange(s + 1, s + 1);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  // 输入闭合符号时跳过
  if (!mod && !ev.altKey && s === e && (ev.key === ')' || ev.key === ']' || ev.key === '}') && v[s] === ev.key) {
    ev.preventDefault();
    ta.setSelectionRange(s + 1, s + 1);
    return;
  }

  if (!HOST && mod) handleBrowserShortcut(ev);
}

function handleTab(ta, back) {
  const v = ta.value;
  const kind = kindOf(v);
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const blk = S.blocks[S.active];
  if (kind === 'table' && s === e && !(blk && blk.type === 'frontmatter')) { tableTab(ta, back); return; }
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  // 普通段落 / 引用里行首缩进 4 个空格会变成代码块：只在行中间插入空格，行首按 Tab 不做事
  if ((kind === 'paragraph' || kind === 'quote') && !(blk && blk.type === 'frontmatter')) {
    if (!back && s === e && v.slice(ls, s).trim()) insertText(ta, '    ');
    return;
  }
  const endRef = e > s && v[e - 1] === '\n' ? e - 1 : e;
  let le = v.indexOf('\n', endRef);
  if (le < 0) le = v.length;
  const lines = v.slice(ls, le).split('\n');
  const unitFor = (l) => {
    const m = LIST_RE.exec(l);
    if (m) return m[3] ? m[2].length + m[5].length : 2;
    return 4;
  };
  let delta0 = 0;
  let total = 0;
  const out = lines.map((l, idx) => {
    const u = unitFor(l);
    if (!back) {
      if (idx === 0) delta0 = u;
      total += u;
      return ' '.repeat(u) + l;
    }
    const m = /^ */.exec(l)[0].length;
    const r = Math.min(m, u);
    if (idx === 0) delta0 = -r;
    total -= r;
    return l.slice(r);
  });
  const nv = v.slice(0, ls) + out.join('\n') + v.slice(le);
  setTA(ta, nv, Math.max(ls, s + delta0), Math.max(ls, e + total));
}

// ============================================================
// 粘贴 / 拖拽图片
// ============================================================
function onPaste(ev) {
  const cd = ev.clipboardData;
  if (!cd) return;
  const files = Array.from(cd.files || []).filter((f) => /^image\//.test(f.type));
  if (files.length) {
    ev.preventDefault();
    files.forEach(saveImageFile);
    return;
  }
  const ta = ev.target;
  const text = cd.getData('text/plain');
  if (ta && ta.selectionStart !== ta.selectionEnd && /^https?:\/\/\S+$/.test(text.trim())) {
    ev.preventDefault();
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    insertText(ta, `[${sel}](${text.trim()})`);
  }
}

function saveImageFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = String(reader.result);
    if (!HOST) { insertSnippet(`![](${dataUrl})`); return; }
    const id = ++S.imgId;
    const ext = ((file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*/, '')) || 'png';
    S.pendingImgs.set(id, file.name || '');
    post({ type: 'saveImage', id, name: file.name || '', ext, data: dataUrl.slice(dataUrl.indexOf(',') + 1) });
  };
  reader.readAsDataURL(file);
}

function imageSaved(id, path) {
  const name = S.pendingImgs.get(id) || '';
  S.pendingImgs.delete(id);
  if (!path) return;
  const alt = name.replace(/\.[^.]+$/, '');
  insertSnippet(`![${alt}](${encodeURI(path)})`);
}

// ============================================================
// 命令（格式、块插入）
// ============================================================
function curTA(create = true) {
  if (S.mode !== 'wysiwyg') return $('source');
  if (S.ta) return S.ta;
  if (!create || !S.blocks.length) return null;
  activate(clamp(S.lastActive, 0, S.blocks.length - 1), 'end');
  return S.ta;
}

function currentRawOf(i) {
  return S.active === i && S.ta ? trimEndNL(S.ta.value) : trimEndNL(S.blocks[i].raw);
}

function insertSnippet(text) {
  if (S.mode === 'wysiwyg' && !S.ta) {
    const a = clamp(S.lastActive, 0, S.blocks.length - 1);
    if (S.blocks[a].raw === '') spliceRaw(a, 1, [text], 0, 'end');
    else spliceRaw(a, 1, [S.blocks[a].raw, text], 1, 'end');
    return;
  }
  const ta = curTA();
  if (!ta) return;
  ta.focus();
  insertText(ta, text);
}

function insertBlock(raw, caret) {
  if (S.mode !== 'wysiwyg') {
    const ta = $('source');
    const v = ta.value;
    const s = ta.selectionStart;
    const head = v.slice(0, s);
    const pre = head === '' || /\n\n$/.test(head) ? '' : head.endsWith('\n') ? '\n' : '\n\n';
    ta.setRangeText(pre + raw + '\n\n', s, ta.selectionEnd, 'preserve');
    const p = s + pre.length + caret;
    ta.setSelectionRange(p, p);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
    return;
  }
  const a = clamp(S.active >= 0 ? S.active : S.lastActive, 0, S.blocks.length - 1);
  const cur = currentRawOf(a);
  if (cur.trim() === '') spliceRaw(a, 1, [raw], 0, caret);
  else spliceRaw(a, 1, [cur, raw], 1, caret);
}

function selLines(ta) {
  const v = ta.value;
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  const endRef = e > s && v[e - 1] === '\n' ? e - 1 : e;
  let le = v.indexOf('\n', endRef);
  if (le < 0) le = v.length;
  return { ls, le };
}

function applyLines(ta, fn) {
  const v = ta.value;
  const { ls, le } = selLines(ta);
  const collapsed = ta.selectionStart === ta.selectionEnd;
  const out = fn(v.slice(ls, le).split('\n')).join('\n');
  const nv = v.slice(0, ls) + out + v.slice(le);
  if (collapsed) setTA(ta, nv, ls + out.length);
  else setTA(ta, nv, ls, ls + out.length);
}

function toggleWrap(left, right) {
  const ta = curTA();
  if (!ta) return;
  ta.focus();
  const v = ta.value;
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const sel = v.slice(s, e);
  if (sel.length >= left.length + right.length && sel.startsWith(left) && sel.endsWith(right)) {
    const inner = sel.slice(left.length, sel.length - right.length);
    ta.setRangeText(inner, s, e, 'preserve');
    setTA(ta, ta.value, s, s + inner.length);
    return;
  }
  if (v.slice(s - left.length, s) === left && v.slice(e, e + right.length) === right && left !== right + 'x') {
    const nv = v.slice(0, s - left.length) + sel + v.slice(e + right.length);
    setTA(ta, nv, s - left.length, e - left.length);
    return;
  }
  ta.setRangeText(left + sel + right, s, e, 'preserve');
  if (s === e) setTA(ta, ta.value, s + left.length);
  else setTA(ta, ta.value, s + left.length, e + left.length);
}

function cmdHeading(n) {
  const ta = curTA();
  if (!ta) return;
  const v = ta.value;
  const kind = kindOf(v);
  const cur = /^\s{0,3}(#{1,6})\s/.exec(v);
  if (cur && cur[1].length === n) n = 0;
  if (S.mode === 'wysiwyg' && (kind === 'paragraph' || kind === 'heading')) {
    const t = v.split('\n').map((l) => l.trim()).join(' ').replace(/^#{1,6}\s+/, '').trim();
    const out = n > 0 ? '#'.repeat(n) + ' ' + t : t;
    setTA(ta, out, out.length);
    return;
  }
  applyLines(ta, (lines) => lines.map((l) => {
    const t = l.replace(/^\s{0,3}#{1,6}\s+/, '');
    return n > 0 ? '#'.repeat(n) + ' ' + t : t;
  }));
}

const STRIP_MARK = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/;
function togglePrefix(re, make) {
  const ta = curTA();
  if (!ta) return;
  applyLines(ta, (lines) => {
    const ne = lines.filter((l) => l.trim() !== '');
    const all = ne.length > 0 && ne.every((l) => re.test(l));
    let k = 0;
    return lines.map((l) => {
      if (l.trim() === '') return l;
      if (all) return l.replace(re, '');
      return make(l.replace(STRIP_MARK, '').replace(/^\s{0,3}>\s?/, ''), ++k);
    });
  });
}

function cmdLink() {
  const ta = curTA();
  if (!ta) return;
  const s = ta.selectionStart;
  const e = ta.selectionEnd;
  const sel = ta.value.slice(s, e);
  if (sel) {
    ta.setRangeText(`[${sel}](https://)`, s, e, 'preserve');
    const u = s + sel.length + 3;
    setTA(ta, ta.value, u, u + 8);
  } else {
    ta.setRangeText('[链接文字](https://)', s, e, 'preserve');
    setTA(ta, ta.value, s + 1, s + 5);
  }
}

// 常驻的文字样式工具栏：当前正文字段 + 只改内容、不动选区的写入函数
initFormatBar({
  getTA: () => (S.mode === 'wysiwyg' ? S.ta : $('source')),
  // 工具栏的下拉框 / 输入框拿着焦点，所以只改内容、不动选区（改选区会把焦点抢回正文）
  setValue(ta, v, a, b) {
    if (ta.isCE) {
      ta.value = v;
      ta._sel = [a, b];
      if (document.activeElement === ta) ta.setSelectionRange(a, b);
      onActiveInput();
    } else {
      ta.value = v;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      if (document.activeElement === ta) ta.setSelectionRange(a, b);
    }
  },
});

function command(name, arg) {
  switch (name) {
    case 'bold': toggleWrap('**', '**'); break;
    case 'italic': toggleWrap('*', '*'); break;
    case 'code': toggleWrap('`', '`'); break;
    case 'strike': toggleWrap('~~', '~~'); break;
    case 'underline': toggleWrap('<u>', '</u>'); break;
    case 'textStyle': focusFormatBar(); break;
    case 'math': toggleWrap('$', '$'); break;
    case 'link': cmdLink(); break;
    case 'heading': cmdHeading(Number(arg) || 0); break;
    case 'paragraph': cmdHeading(0); break;
    case 'quote': togglePrefix(/^\s{0,3}>\s?/, (l) => '> ' + l); break;
    case 'ul': togglePrefix(/^\s*[-*+]\s+(?!\[[ xX]\]\s)/, (l) => '- ' + l); break;
    case 'ol': togglePrefix(/^\s*\d{1,9}[.)]\s+/, (l, k) => k + '. ' + l); break;
    case 'task': togglePrefix(/^\s*[-*+]\s+\[[ xX]\]\s+/, (l) => '- [ ] ' + l); break;
    case 'codeBlock': {
      const ta = curTA(false);
      const sel = ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '';
      insertBlock('```\n' + sel + '\n```', 4);
      break;
    }
    case 'mathBlock': insertBlock('$$\n\n$$', 3); break;
    case 'table': insertBlock('| 列 1 | 列 2 | 列 3 |\n| ---- | ---- | ---- |\n|      |      |      |', 2); break;
    case 'hr': insertBlock('---', 3); break;
    case 'mermaid': insertBlock('```mermaid\ngraph TD\n  A[开始] --> B[结束]\n```', 11); break;
    case 'snippet': insertSnippet(String(arg || '')); break;
    default: break;
  }
}

function handleBrowserShortcut(ev) {
  const k = ev.key.toLowerCase();
  const map = { b: 'bold', i: 'italic', k: 'link' };
  if (map[k] && !ev.shiftKey) { ev.preventDefault(); command(map[k]); }
  else if (k === 'z') { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); }
  else if (k === 'f') { ev.preventDefault(); showFind(false); }
  else if (/^[0-6]$/.test(k) && !ev.shiftKey) { ev.preventDefault(); command('heading', Number(k)); }
}

// ============================================================
// 渲染态的点击：激活块 / 勾选任务 / 打开链接
// ============================================================
function mapCaret(raw, rendered) {
  let ri = 0;
  if (kindOf(raw) === 'fence' || kindOf(raw) === 'math') {
    const nl = raw.indexOf('\n');
    if (nl >= 0) ri = nl + 1;
  }
  for (const ch of rendered) {
    if (/\s/.test(ch)) continue;
    const k = raw.indexOf(ch, ri);
    if (k < 0) break;
    ri = k + ch.length;
  }
  return ri;
}

function caretFromClick(sec, ev, raw) {
  let range = null;
  if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(ev.clientX, ev.clientY);
  else if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(ev.clientX, ev.clientY);
    if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); }
  }
  if (!range || !sec.contains(range.startContainer)) return raw.length;
  const pre = document.createRange();
  pre.setStart(sec, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  return mapCaret(raw, pre.toString());
}

function openLinkEl(a) {
  const href = a.getAttribute('href') || '';
  if (href.startsWith('#')) {
    let id = href.slice(1);
    try { id = decodeURIComponent(id); } catch (e) { /* ignore */ }
    const root = S.mode === 'split' ? $('preview') : $('editor');
    const ids = [id, 'h-' + id];
    const t = Array.from(root.querySelectorAll('[id]')).find((n) => ids.indexOf(n.id) >= 0);
    if (t) t.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  post({ type: 'openLink', url: href });
}

function toggleTask(i, sec, cb) {
  const boxes = Array.from(sec.querySelectorAll('input[type=checkbox]'));
  const n = boxes.indexOf(cb);
  const b = S.blocks[i];
  if (n < 0 || !b) return;
  let k = 0;
  const raw = b.raw.replace(/^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/gm, (m, pre, mark) => {
    const r = k === n ? pre + '[' + (mark === ' ' ? 'x' : ' ') + ']' : m;
    k++;
    return r;
  });
  if (raw === b.raw) return;
  flushSnapshot();
  const nb = lexBlock(raw, defsOf(S.blocks));
  if (nb.length === 1) {
    nb[0].sep = b.sep;
    S.blocks[i] = nb[0];
    refreshNode(i);
  }
  afterStructureChange();
}

$('editor').addEventListener('click', (ev) => {
  const t = ev.target;
  const sec = t.closest && t.closest('.blk');
  if (!sec) return;
  ev.stopPropagation();
  const i = Number(sec.dataset.i);
  if (i === S.active) return;
  if (t.matches && t.matches('input[type=checkbox]')) {
    ev.preventDefault();
    toggleTask(i, sec, t);
    return;
  }
  const a = t.closest('a');
  if (a && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); openLinkEl(a); return; }
  if (a) ev.preventDefault();
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sec.contains(sel.anchorNode)) return;
  const raw = S.blocks[i].raw;
  const caret = caretFromClick(sec, ev, raw);
  activate(i, caret);
});

// 空白区域点击：
//  - 两侧空白：只结束编辑、显示预览
//  - 版心内的块间隙 / 顶部：编辑最近的块
//  - 内容下方：编辑最后一块（最后一块不是普通段落时，在末尾新建一个空段落）
$('pane-wysiwyg').addEventListener('click', (ev) => {
  if (S.mode !== 'wysiwyg') return;
  if (ev.target.closest && ev.target.closest('.blk')) return;
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const secs = Array.from($('editor').children);
  const er = $('editor').getBoundingClientRect();
  let L = er.left;
  let R = er.right;
  if (secs.length) {
    L = Math.min(...secs.map((e) => e.getBoundingClientRect().left));
    R = Math.max(...secs.map((e) => e.getBoundingClientRect().right));
  }
  const x = ev.clientX;
  const y = ev.clientY;
  if (x < L || x > R) { if (S.active >= 0) deactivate(); return; }
  if (!secs.length) return;
  const lastRect = secs[secs.length - 1].getBoundingClientRect();
  if (y > lastRect.bottom) {
    const lb = S.blocks[S.blocks.length - 1];
    if (lb.type === 'paragraph') { activate(S.blocks.length - 1, 'end'); return; }
    deactivate();
    spliceRaw(S.blocks.length, 0, [''], 0, 'start');
    return;
  }
  let best = 0;
  let bd = Infinity;
  secs.forEach((e, k) => {
    const r = e.getBoundingClientRect();
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (d < bd) { bd = d; best = k; }
  });
  activate(best, 'end');
});

// ---------- 全选 / 复制为 Markdown ----------
function selectAllDoc() {
  if (S.mode !== 'wysiwyg') return false;
  deactivate();
  const r = document.createRange();
  r.selectNodeContents($('editor'));
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  S.allSelected = true;
  return true;
}
function clearAllSelected() { S.allSelected = false; }
function replaceWholeDoc(text) {
  S.allSelected = false;
  flushSnapshot();
  loadText(text);
  activate(0, 'end');
  afterStructureChange();
}
/** 当前原生选区若跨多个块，返回 {lo, hi, sIdx, eIdx}（块下标与块内 raw 偏移）。 */
function selectionSpan() {
  if (S.mode !== 'wysiwyg') return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const ed = $('editor');
  if (!ed.contains(r.startContainer) || !ed.contains(r.endContainer)) return null;
  const rawOf = (i) => (i === S.active && S.ta ? S.ta.value : S.blocks[i].raw);
  const locate = (node, off, isStart) => {
    let sec = null;
    if (node === ed) {
      const k = isStart ? off : off - 1;
      sec = ed.children[Math.max(0, Math.min(k, ed.children.length - 1))];
      if (!sec) return null;
      const i = Number(sec.dataset.i);
      return { i, idx: isStart ? (off >= ed.children.length ? rawOf(i).length : 0) : rawOf(i).length };
    }
    const el = node.nodeType === 1 ? node : node.parentElement;
    sec = el && el.closest ? el.closest('#editor .blk') : null;
    if (!sec) return null;
    const i = Number(sec.dataset.i);
    const pre = document.createRange();
    pre.setStart(sec, 0);
    pre.setEnd(node, off);
    const txt = pre.toString();
    const raw = rawOf(i);
    return { i, idx: i === S.active ? Math.min(txt.length, raw.length) : mapCaret(raw, txt) };
  };
  const s0 = locate(r.startContainer, r.startOffset, true);
  const e0 = locate(r.endContainer, r.endOffset, false);
  if (!s0 || !e0 || s0.i === e0.i) return null;
  if (s0.i > e0.i) return null;
  return { lo: s0.i, hi: e0.i, sIdx: s0.idx, eIdx: e0.idx };
}
function spanMarkdown(sp) {
  const rawOf = (i) => (i === S.active && S.ta ? S.ta.value : S.blocks[i].raw);
  const parts = [];
  for (let i = sp.lo; i <= sp.hi; i++) {
    let t = trimEndNL(rawOf(i));
    if (i === sp.hi) t = t.slice(0, sp.eIdx);
    if (i === sp.lo) t = t.slice(sp.sIdx);
    parts.push(t);
  }
  return parts.join('\n\n');
}
/** 删除跨块选区，并让光标落在合并后的块里。 */
function deleteSpan(sp) {
  const rawOf = (i) => (i === S.active && S.ta ? S.ta.value : S.blocks[i].raw);
  const merged = rawOf(sp.lo).slice(0, sp.sIdx) + rawOf(sp.hi).slice(sp.eIdx);
  let { lo, hi } = sp;
  const a = S.active;
  if (a >= 0 && (a < lo || a > hi)) {
    const sh = commitActive();
    if (a < lo) { lo += sh; hi += sh; }
  } else { S.active = -1; S.ta = null; }
  spliceRaw(lo, hi - lo + 1, [trimEndNL(merged).replace(/^\n+/, '')], 0, sp.sIdx);
}
function selectedMarkdown() {
  if (S.mode !== 'wysiwyg') return null;
  if (S.allSelected) return getMarkdown();
  const sp = selectionSpan();
  return sp ? spanMarkdown(sp) : null;
}
document.addEventListener('copy', (ev) => {
  const md = selectedMarkdown();
  if (md != null && ev.clipboardData) { ev.clipboardData.setData('text/plain', md); ev.preventDefault(); }
});
document.addEventListener('cut', (ev) => {
  if (!S.allSelected && ev.clipboardData) {
    const sp = selectionSpan();
    if (sp) { ev.clipboardData.setData('text/plain', spanMarkdown(sp)); ev.preventDefault(); deleteSpan(sp); }
    return;
  }
  if (!S.allSelected || !ev.clipboardData) return;
  ev.clipboardData.setData('text/plain', getMarkdown());
  ev.preventDefault();
  replaceWholeDoc('');
});
document.addEventListener('keydown', (ev) => {
  const t = ev.target;
  const inInput = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
  const mod = ev.metaKey || ev.ctrlKey;
  if (mod && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'a' && !inInput) {
    if (selectAllDoc()) ev.preventDefault();
    return;
  }
  if (!S.allSelected) {
    if (mod || ev.altKey || inInput) return;
    const sp = selectionSpan();
    if (!sp) return;
    if (ev.key === 'Backspace' || ev.key === 'Delete' || ev.key === 'Enter') { ev.preventDefault(); deleteSpan(sp); return; }
    if (ev.key.length === 1 && !ev.isComposing) deleteSpan(sp);
    return;
  }
  if (mod) return;
  if (ev.key === 'Backspace' || ev.key === 'Delete') { ev.preventDefault(); replaceWholeDoc(''); return; }
  if (ev.key.length === 1 && !ev.isComposing) { replaceWholeDoc(''); return; }
  if (ev.key === 'Enter') { ev.preventDefault(); replaceWholeDoc(''); return; }
  clearAllSelected();
}, true);
document.addEventListener('mousedown', clearAllSelected, true);

// ---------- 多行选择：行尾空白与块间空隙也涂上选区颜色（像代码编辑器那样整行高亮） ----------
let fillRaf = 0;
function updateSelFill() {
  fillRaf = 0;
  const pane = $('pane-wysiwyg');
  let host = pane.querySelector(':scope > #selfill');
  if (!host) { host = document.createElement('div'); host.id = 'selfill'; pane.appendChild(host); }
  host.textContent = '';
  document.body.classList.remove('selfill');
  if (S.mode !== 'wysiwyg') return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  const ed = $('editor');
  if (!ed.contains(r.startContainer) || !ed.contains(r.endContainer)) return;
  const secs = Array.from(ed.children).filter((e) => r.intersectsNode(e));
  if (secs.length < 1 || secs.length > 400) return;
  const pr = pane.getBoundingClientRect();
  const rects = secs.map((e) => e.getBoundingClientRect());
  const L = Math.min(...rects.map((q) => q.left));
  const R = Math.max(...rects.map((q) => q.right));

  // 每个被选中文本节点的行矩形（按选区裁剪），行高用其父元素的 line-height
  const lines = [];
  secs.forEach((sec, si) => {
    const w = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
    let t;
    while ((t = w.nextNode())) {
      if (!t.nodeValue.length || !r.intersectsNode(t)) continue;
      const rr = document.createRange();
      rr.selectNodeContents(t);
      if (t === r.startContainer) rr.setStart(t, r.startOffset);
      if (t === r.endContainer) rr.setEnd(t, r.endOffset);
      const pe = t.parentElement;
      const cs = pe ? getComputedStyle(pe) : null;
      let lh = cs ? parseFloat(cs.lineHeight) : NaN;
      if (!lh || isNaN(lh)) lh = (cs ? parseFloat(cs.fontSize) : 16) * 1.6;
      Array.from(rr.getClientRects()).forEach((q) => {
        if (q.height > 0 && q.width > 0) lines.push({ top: q.top, bottom: q.bottom, right: q.right, left: q.left, lh, si });
      });
    }
  });
  if (!lines.length) return;
  const lastTop = Math.max(...lines.map((q) => q.top));
  const frag = document.createDocumentFragment();
  const put = (x, y, w, h) => {
    if (w <= 0.5 || h <= 0) return;
    const el = document.createElement('i');
    el.style.left = (x - pr.left + pane.scrollLeft) + 'px';
    el.style.top = (y - pr.top + pane.scrollTop) + 'px';
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    frag.appendChild(el);
  };
  const firstTop = Math.min(...lines.map((q) => q.top));
  // 文字本身的选区底色也由我们统一绘制（原生选区底色与自绘填充在 WebKit / 专注模式 / 窗口失焦时会不一致）
  lines.forEach((q) => {
    const h = Math.max(q.lh, q.bottom - q.top);
    put(q.left, q.top - (h - (q.bottom - q.top)) / 2, q.right - q.left, h);
  });
  document.body.classList.add('selfill');
  // 0) 非首行：行首（列表序号 / 缩进区域）也涂上
  lines.forEach((q) => {
    if (q.top <= firstTop + 2) return;
    const h = Math.max(q.lh, q.bottom - q.top);
    put(L, q.top - (h - (q.bottom - q.top)) / 2, q.left - L + 0.5, h);
  });
  // 1) 每一行（选区最后一行除外）从文字末尾一直涂到版心右边缘
  lines.forEach((q) => {
    if (q.top >= lastTop - 2) return;
    const h = Math.max(q.lh, q.bottom - q.top);
    put(q.right - 0.5, q.top - (h - (q.bottom - q.top)) / 2, R - q.right + 0.5, h);
  });
  // 2) 相邻两行（同块内的段间距、块与块之间、空行）之间的空隙整行涂满
  const rows = [];
  lines.slice().sort((x, y) => x.top - y.top).forEach((q) => {
    const h = Math.max(q.lh, q.bottom - q.top);
    const top = q.top - (h - (q.bottom - q.top)) / 2;
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.rawTop - q.top) < 3) { last.bottom = Math.max(last.bottom, top + h); return; }
    rows.push({ rawTop: q.top, top, bottom: top + h });
  });
  for (let k = 0; k + 1 < rows.length; k++) {
    const gap = rows[k + 1].top - rows[k].bottom;
    if (gap > 0.5 && gap < 600) put(L, rows[k].bottom - 0.5, R - L, gap + 1);
  }
  host.appendChild(frag);
}
function scheduleSelFill() { if (!fillRaf) fillRaf = requestAnimationFrame(updateSelFill); }
document.addEventListener('selectionchange', scheduleSelFill);

$('preview').addEventListener('click', (ev) => {
  const a = ev.target.closest && ev.target.closest('a');
  if (a) { ev.preventDefault(); openLinkEl(a); }
});

['dragover', 'drop'].forEach((evt) => document.addEventListener(evt, (ev) => ev.preventDefault()));
document.addEventListener('drop', (ev) => {
  const files = Array.from((ev.dataTransfer && ev.dataTransfer.files) || []).filter((f) => /^image\//.test(f.type));
  files.forEach(saveImageFile);
});

// ============================================================
// 源码 / 分屏模式
// ============================================================
let previewTimer = null;
const previewCache = new Map();

function renderPreview() {
  const text = $('source').value;
  const d = lexDoc(text);
  const hasDefs = d.blocks.some((b) => b.type === 'def');
  const frag = document.createDocumentFragment();
  d.blocks.forEach((b) => {
    const sec = document.createElement('section');
    sec.className = 'blk';
    const key = b.type + '\u0000' + b.raw;
    if (!hasDefs && previewCache.has(key)) sec.innerHTML = previewCache.get(key);
    else {
      sec.innerHTML = blockHTML(b);
      if (!hasDefs) {
        if (previewCache.size > 3000) previewCache.clear();
        previewCache.set(key, sec.innerHTML);
      }
    }
    postRender(sec);
    frag.appendChild(sec);
  });
  const pane = $('pane-preview');
  const st = pane.scrollTop;
  $('preview').replaceChildren(frag);
  pane.scrollTop = st;
}

$('source').addEventListener('input', () => {
  scheduleChange(false);
  if (S.mode === 'split') {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 150);
  }
});
$('source').addEventListener('keydown', (ev) => {
  if (ev.isComposing || ev.keyCode === 229) return;
  const ta = ev.target;
  if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey) {
    ev.preventDefault();
    if (ta.selectionStart === ta.selectionEnd && !ev.shiftKey) insertText(ta, '    ');
    else handleTab(ta, ev.shiftKey);
    return;
  }
  if (!HOST && (ev.metaKey || ev.ctrlKey)) handleBrowserShortcut(ev);
});
$('source').addEventListener('paste', onPaste);
$('source').addEventListener('scroll', () => {
  if (S.mode !== 'split') return;
  const s = $('source');
  const p = $('pane-preview');
  const r = s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight);
  p.scrollTop = r * Math.max(0, p.scrollHeight - p.clientHeight);
}, { passive: true });

function setMode(m) {
  if (m === S.mode || !['wysiwyg', 'source', 'split'].includes(m)) return;
  flushSnapshot();
  if (S.mode === 'wysiwyg') {
    const off = caretOffset();
    commitActive();
    $('source').value = getMarkdownRaw();
    S.mode = m;
    document.body.dataset.mode = m;
    renderPreview();
    $('source').focus({ preventScroll: true });
    $('source').setSelectionRange(off, off);
  } else if (m === 'wysiwyg') {
    const off = $('source').selectionStart;
    const text = $('source').value;
    S.mode = 'wysiwyg';
    document.body.dataset.mode = 'wysiwyg';
    loadText(text);
    S.mode = 'wysiwyg';
    activateAtOffset(off);
  } else {
    S.mode = m;
    document.body.dataset.mode = m;
    renderPreview();
  }
  emitOutline();
}

// ============================================================
// Mermaid（按需加载）
// ============================================================
const mermaidCache = new Map();
const mermaidInflight = new Map();
let mermaidChain = Promise.resolve();
let mermaidSeq = 0;

// ---------- 导入的 Typora 主题 ----------
function rerenderMermaids() {
  document.querySelectorAll('.mermaid-block[data-done]').forEach((n) => { delete n.dataset.done; });
  document.querySelectorAll('.mermaid-block').forEach((n) => {
    n.innerHTML = `<pre class="mermaid-src">${esc(n.dataset.src || '')}</pre>`;
  });
  renderMermaids(document.body);
}
function lumOf(c) {
  const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?/.exec(c || '');
  if (!m) return null;
  return { l: (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) / 255, a: m[4] == null ? 1 : Number(m[4]) };
}
function clearCustomInline() {
  const r = document.documentElement;
  ['--bg', '--fg'].forEach((k) => r.style.removeProperty(k));
  delete r.dataset.tone;
}
function applyCustom(css, base) {
  if (S.opts.theme !== 'custom') css = '';
  const key = css + '\u0000' + base;
  if (key === S.customKey) return;
  S.customKey = key;
  let st = document.getElementById('custom-theme');
  clearCustomInline();
  const ty = document.getElementById('app-typo');
  if (ty) ty.disabled = !!css;
  if (!css) {
    if (st) st.remove();
    S.lastBg = null;
    reportBackground();
    return;
  }
  if (!st) { st = document.createElement('style'); st.id = 'custom-theme'; document.head.appendChild(st); }
  try { st.textContent = transformTyporaCss(css, base); } catch (e) { st.textContent = ''; }
  requestAnimationFrame(() => {
    const r = document.documentElement;
    const ed = getComputedStyle($('editor'));
    const bgE = lumOf(ed.backgroundColor);
    let bgc = null;
    if (bgE && bgE.a > 0.5) bgc = ed.backgroundColor;
    else bgc = getComputedStyle(document.body).backgroundColor;
    if (bgc) r.style.setProperty('--bg', bgc);
    const fg = ed.color;
    if (fg) r.style.setProperty('--fg', fg);
    const lb = lumOf(bgc);
    r.dataset.tone = lb && lb.l < 0.5 ? 'dark' : 'light';
    rerenderMermaids();
    S.lastBg = null;
    reportBackground();
  });
}

function isDark() {
  const t = document.documentElement.dataset.theme;
  if (['night', 'solarized-dark', 'nord', 'dracula', 'gruvbox', 'amber'].includes(t)) return true;
  if (t === 'custom') return document.documentElement.dataset.tone === 'dark';
  if (t === 'auto') return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  return false;
}
function loadMermaid() {
  if (window.mermaid) return Promise.resolve(window.mermaid.default || window.mermaid);
  if (!loadMermaid.p) {
    loadMermaid.p = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'vendor/mermaid.min.js';
      s.onload = () => res(window.mermaid.default || window.mermaid);
      s.onerror = () => rej(new Error('无法加载 mermaid'));
      document.head.appendChild(s);
    });
  }
  return loadMermaid.p;
}
function getMermaid(src) {
  const key = (isDark() ? 'd' : 'l') + '\u0000' + src;
  if (mermaidCache.has(key)) return Promise.resolve(mermaidCache.get(key));
  if (mermaidInflight.has(key)) return mermaidInflight.get(key);
  const p = (mermaidChain = mermaidChain.then(async () => {
    try {
      const m = await loadMermaid();
      m.initialize({ startOnLoad: false, theme: isDark() ? 'dark' : 'default', securityLevel: 'strict' });
      const id = 'mmd' + (++mermaidSeq);
      const { svg } = await m.render(id, src);
      document.querySelectorAll('[id^="dmmd"]').forEach((x) => x.remove());
      return { svg };
    } catch (e) {
      document.querySelectorAll('[id^="dmmd"]').forEach((x) => x.remove());
      return { error: String((e && e.message) || e) };
    }
  }));
  mermaidInflight.set(key, p);
  p.then((r) => { mermaidCache.set(key, r); mermaidInflight.delete(key); });
  return p;
}
function applyMermaid(n, r) {
  if (!n.isConnected) return;
  if (r.svg) n.innerHTML = r.svg;
  else n.innerHTML = `<pre class="mermaid-error">${esc(r.error || '渲染失败')}</pre>`;
  n.dataset.done = '1';
}
function renderMermaids(root) {
  root.querySelectorAll('.mermaid-block:not([data-done])').forEach((n) => {
    getMermaid(n.dataset.src || '').then((r) => applyMermaid(n, r));
  });
}

// ============================================================
// 查找 / 替换
// ============================================================
function showFind(withReplace) {
  const bar = $('findbar');
  bar.hidden = false;
  $('f-replace-row').hidden = !withReplace;
  const ta = (S.mode === 'wysiwyg' ? S.ta : $('source'));
  if (ta && ta.selectionStart !== ta.selectionEnd) {
    const t = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (!t.includes('\n')) $('f-q').value = t;
  }
  $('f-q').focus();
  $('f-q').select();
  updateFindCount();
}
function hideFind() {
  $('findbar').hidden = true;
  const ta = curTA(false);
  if (ta) ta.focus({ preventScroll: true });
}
function findRegex() {
  const q = $('f-q').value;
  if (!q) return null;
  const flags = 'g' + ($('f-case').checked ? '' : 'i');
  try {
    return new RegExp($('f-re').checked ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  } catch (e) { return null; }
}
function findMatches(text) {
  const re = findRegex();
  if (!re) return [];
  const out = [];
  let m;
  while ((m = re.exec(text)) && out.length < 20000) {
    if (m[0] === '') { re.lastIndex++; continue; }
    out.push({ s: m.index, e: m.index + m[0].length });
  }
  return out;
}
function updateFindCount() {
  const ms = findMatches(getMarkdown());
  $('f-count').textContent = $('f-q').value ? (ms.length ? ms.length + ' 项' : '无结果') : '';
}
function selectRange(s, e) {
  if (S.mode !== 'wysiwyg') {
    const ta = $('source');
    ta.blur();
    ta.setSelectionRange(s, e);
    ta.focus();
    return;
  }
  const { starts } = joinBlocks(S.blocks, S.lead);
  let idx = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= s) idx = i;
  let starts2 = starts;
  if (S.active !== idx) {
    // 先把上一个活动块提交（重新分词、清掉旧的渲染缓存），再激活目标块
    if (S.active >= 0) {
      commitActive();
      starts2 = joinBlocks(S.blocks, S.lead).starts;
      idx = 0;
      for (let i = 0; i < starts2.length; i++) if (starts2[i] <= s) idx = i;
    }
    S.active = idx;
    S.lastActive = idx;
    renderAll();
  }
  const ta = S.ta;
  if (!ta) return;
  fit(ta);
  const loc = s - starts2[idx];
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(loc, loc + (e - s));
  ta.closest('.blk').scrollIntoView({ block: 'center' });
}
function findNext(dir) {
  if (S.mode === 'wysiwyg' && S.active >= 0) {
    // 先保证模型和文本一致（不改变块结构，避免偏移漂移）
    const b = S.blocks[S.active];
    if (S.ta) b.raw = S.ta.value;
  }
  const text = getMarkdown();
  const ms = findMatches(text);
  $('f-count').textContent = $('f-q').value ? (ms.length ? ms.length + ' 项' : '无结果') : '';
  if (!ms.length) return;
  let cur = S.find.cursor;
  const ta = S.mode === 'wysiwyg' ? S.ta : $('source');
  if (ta) {
    const base = S.mode === 'wysiwyg' ? caretOffset() - ta.selectionStart : 0;
    cur = dir > 0 ? base + ta.selectionEnd : base + ta.selectionStart;
    if (S.mode === 'wysiwyg') cur = caretOffset() - ta.selectionStart + (dir > 0 ? ta.selectionEnd : ta.selectionStart);
  }
  let pick;
  if (dir > 0) pick = ms.find((m) => m.s >= cur) || ms[0];
  else {
    const before = ms.filter((m) => m.e <= cur);
    pick = before.length ? before[before.length - 1] : ms[ms.length - 1];
  }
  S.find.cursor = pick.e;
  selectRange(pick.s, pick.e);
  const k = ms.indexOf(pick) + 1;
  $('f-count').textContent = `${k} / ${ms.length}`;
}
function replaceCurrent() {
  const ta = S.mode === 'wysiwyg' ? S.ta : $('source');
  const re = findRegex();
  if (ta && re) {
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    re.lastIndex = 0;
    const m = re.exec(sel);
    if (m && m[0] === sel && sel !== '') {
      const rep = $('f-re').checked ? sel.replace(new RegExp(re.source, re.flags.replace('g', '')), $('f-r').value) : $('f-r').value;
      insertText(ta, rep);
    }
  }
  findNext(1);
}
function replaceAll() {
  const re = findRegex();
  if (!re) return;
  flushSnapshot();
  if (S.mode === 'wysiwyg') commitActive();
  const text = getMarkdown();
  const rep = $('f-r').value;
  let n = 0;
  const nt = text.replace(re, (...args) => {
    n++;
    if (!$('f-re').checked) return rep;
    const groups = args.slice(1, -2);
    return rep.replace(/\$(\d+|&)/g, (mm, g) => (g === '&' ? args[0] : groups[Number(g) - 1] || ''));
  });
  if (n === 0) return;
  S.loading = true;
  if (S.mode === 'wysiwyg') loadText(nt);
  else { $('source').value = nt; renderPreview(); }
  S.loading = false;
  pushSnapshot();
  scheduleChange(true);
  $('f-count').textContent = `已替换 ${n} 处`;
}
$('f-q').addEventListener('input', () => { S.find.cursor = 0; updateFindCount(); });
$('f-q').addEventListener('keydown', (ev) => {
  if (ev.isComposing || ev.keyCode === 229) return;
  if (ev.key === 'Enter') { ev.preventDefault(); findNext(ev.shiftKey ? -1 : 1); }
  if (ev.key === 'Escape') { ev.preventDefault(); hideFind(); }
});
$('f-r').addEventListener('keydown', (ev) => {
  if (ev.isComposing || ev.keyCode === 229) return;
  if (ev.key === 'Enter') { ev.preventDefault(); replaceCurrent(); }
  if (ev.key === 'Escape') { ev.preventDefault(); hideFind(); }
});
$('f-next').addEventListener('click', () => findNext(1));
$('f-prev').addEventListener('click', () => findNext(-1));
$('f-close').addEventListener('click', hideFind);
$('f-rep').addEventListener('click', replaceCurrent);
$('f-repall').addEventListener('click', replaceAll);
$('f-case').addEventListener('change', updateFindCount);
$('f-re').addEventListener('change', updateFindCount);

// ============================================================
// 选项 / 对外 API
// ============================================================
function reportBackground() {
  requestAnimationFrame(() => {
    const c = getComputedStyle(document.body).backgroundColor;
    if (c && c !== S.lastBg) { S.lastBg = c; post({ type: 'background', color: c }); }
  });
}

/** 全局搜索结果定位：line/col 为 0 起的行与列（UTF-16），len 为匹配长度。 */
function revealAt(line, col, len, query) {
  const wasWys = S.mode === 'wysiwyg';
  if (wasWys) deactivate();
  const text = wasWys ? joinBlocks(S.blocks, S.lead).text : $('source').value;
  let off = 0;
  for (let k = 0; k < line; k++) {
    const nl = text.indexOf('\n', off);
    if (nl < 0) break;
    off = nl + 1;
  }
  off += col;
  if (query && text.substr(off, len).toLowerCase() !== query.toLowerCase()) {
    const f = text.toLowerCase().indexOf(query.toLowerCase(), Math.max(0, off - 200));
    if (f >= 0) off = f;
  }
  if (wasWys) {
    const { starts } = joinBlocks(S.blocks, S.lead);
    let idx = 0;
    for (let i = 0; i < starts.length; i++) if (starts[i] <= off) idx = i;
    const local = clamp(off - starts[idx], 0, S.blocks[idx].raw.length);
    S.active = idx;
    S.lastActive = idx;
    refreshNode(idx);
    placeCaret(local);
    if (S.ta) {
      S.ta.setSelectionRange(local, Math.min(local + len, S.ta.value.length));
      centerCaret();
      if (!document.body.classList.contains('typewriter')) {
        const pane = $('pane-wysiwyg');
        const y = S.ta.getBoundingClientRect().top - pane.getBoundingClientRect().top;
        if (y < 80 || y > pane.clientHeight - 80) pane.scrollTop += y - pane.clientHeight / 3;
      }
    }
  } else {
    const src = $('source');
    src.focus({ preventScroll: true });
    src.setSelectionRange(off, off + len);
    const y = caretTop(src, off);
    src.scrollTop = Math.max(0, y - src.clientHeight / 3);
  }
}

function setOptions(o) {
  const r = document.documentElement;
  if ('baseDir' in o && (o.baseDir || '') !== S.baseDir) {
    S.baseDir = o.baseDir || '';
    if (S.mode === 'wysiwyg') refreshAllInactive();
    else renderPreview();
  }
  if ('theme' in o && o.theme !== S.opts.theme) {
    S.opts.theme = o.theme;
    r.dataset.theme = o.theme;
    reportBackground();
    if (o.theme !== 'custom') applyCustom('', '');
    document.querySelectorAll('.mermaid-block[data-done]').forEach((n) => { delete n.dataset.done; });
    document.querySelectorAll('.mermaid-block').forEach((n) => {
      n.innerHTML = `<pre class="mermaid-src">${esc(n.dataset.src || '')}</pre>`;
    });
    renderMermaids(document.body);
  }
  if ('customCss' in o) applyCustom(o.customCss || '', o.customBase || '');
  if ('fontSize' in o) r.style.setProperty('--fs', o.fontSize + 'px');
  if ('maxWidth' in o) r.style.setProperty('--maxw', o.maxWidth + 'px');
  if ('lineSpacing' in o) r.style.setProperty('--lh', String(o.lineSpacing));
  if ('blockSpacing' in o) r.style.setProperty('--bs', String(o.blockSpacing));
  if ('fontFamily' in o) {
    if (o.fontFamily) r.style.setProperty('--font', o.fontFamily);
    else r.style.removeProperty('--font');
  }
  if ('focus' in o) { S.opts.focus = !!o.focus; document.body.classList.toggle('focus', !!o.focus); }
  if ('typewriter' in o) {
    S.opts.typewriter = !!o.typewriter;
    document.body.classList.toggle('typewriter', !!o.typewriter);
    if (o.typewriter) centerCaret();
  }
  if ('fontList' in o) setFontList(o.fontList);
  if ('fmtbar' in o) setFormatBarVisible(!!o.fmtbar);
  if ('topInset' in o) setFormatBarInset(o.topInset);
  if ('mode' in o) setMode(o.mode);
}

function refreshAllInactive() {
  const root = $('editor');
  for (let i = 0; i < root.children.length; i++) {
    if (i !== S.active) fillNode(root.children[i], i);
  }
}

function scrollToHeading(n) {
  if (S.mode === 'wysiwyg') {
    const hs = [];
    S.blocks.forEach((b, i) => { if (b.type === 'heading') hs.push(i); });
    const i = hs[n];
    if (i == null) return;
    const sec = $('editor').children[i];
    if (sec) sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  const d = lexDoc($('source').value);
  const { starts } = joinBlocks(d.blocks, d.lead);
  const items = outlineOf(d.blocks, starts);
  const it = items[n];
  if (!it) return;
  const ta = $('source');
  ta.blur();
  ta.setSelectionRange(it.offset, it.offset);
  ta.focus();
  const hsEls = $('preview').querySelectorAll('h1,h2,h3,h4,h5,h6');
  if (hsEls[n]) hsEls[n].scrollIntoView({ block: 'start' });
}

function beginPrint() {
  const prev = S.mode;
  if (S.mode === 'wysiwyg') {
    if (S.active >= 0) { commitActive(); renderAll(); }
  } else setMode('wysiwyg');
  document.body.dataset.mode = 'wysiwyg';
  return getMermaidAll().then(() => prev);
}
function endPrint(prev) {
  if (prev && prev !== 'wysiwyg') setMode(prev);
}
function getMermaidAll() {
  const ps = [];
  document.querySelectorAll('#editor .mermaid-block').forEach((n) => {
    ps.push(getMermaid(n.dataset.src || '').then((r) => applyMermaid(n, r)));
  });
  return Promise.all(ps);
}

function customExportCss() {
  const st = document.getElementById('custom-theme');
  const r = document.documentElement;
  let extra = '';
  const bg = r.style.getPropertyValue('--bg');
  const fg = r.style.getPropertyValue('--fg');
  if (bg || fg) extra = ':root{' + (bg ? '--bg:' + bg + ';' : '') + (fg ? '--fg:' + fg + ';' : '') + '}\n';
  return extra + (st ? st.textContent : '');
}

async function exportHTML(title) {
  // 注意：这里不能调用 commitActive()——它会把 S.active 清空而界面上输入框还在，
  // 之后继续输入的内容就不再同步到文档了。getMarkdown() 本身已经包含当前块的最新内容。
  const text = getMarkdown();
  const d = lexDoc(text);
  const wrap = document.createElement('div');
  wrap.innerHTML = d.blocks.map((b) => blockHTML(b)).join('\n');
  const jobs = [];
  wrap.querySelectorAll('.mermaid-block').forEach((n) => {
    jobs.push(getMermaid(n.dataset.src || '').then((r) => {
      n.innerHTML = r.svg ? r.svg : `<pre class="mermaid-error">${esc(r.error || '')}</pre>`;
    }));
  });
  await Promise.all(jobs);
  const theme = document.documentElement.dataset.theme || 'auto';
  return '<!doctype html>\n<html lang="zh-CN" data-theme="' + esc(theme) + '" data-tone="' + esc(document.documentElement.dataset.tone || '') + '">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + esc(title || 'Document') + '</title>\n' +
    '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.47/dist/katex.min.css">\n<style>\n' + CSS_BASE + ((document.getElementById('app-typo') || {}).disabled ? '' : CSS_TYPO) +
    '\nbody{height:auto}\n' + customExportCss() + '</style>\n</head>\n<body class="export">\n<article class="md" id="editor">\n' + wrap.innerHTML + '\n</article>\n</body>\n</html>\n';
}

function load(md, opts) {
  S.loading = true;
  if (opts) setOptions(opts);
  loadText(md || '');
  resetHistory();
  S.loading = false;
  emitMeta();
}

// ---------- 大纲：当前所在标题 ----------
let curHeading = -2;
let headTick = null;
function reportCurrentHeading() {
  headTick = null;
  let els;
  let pane;
  if (S.mode === 'wysiwyg') { els = $('editor').querySelectorAll('.blk[data-type="heading"]'); pane = $('pane-wysiwyg'); }
  else if (S.mode === 'split') { els = $('preview').querySelectorAll('h1,h2,h3,h4,h5,h6'); pane = $('pane-preview'); }
  else return;
  const top = pane.getBoundingClientRect().top + 70;
  let n = -1;
  els.forEach((el, k) => { if (el.getBoundingClientRect().top <= top) n = k; });
  if (n !== curHeading) { curHeading = n; post({ type: 'currentHeading', n }); }
}
function scheduleHeading() {
  if (!headTick) headTick = requestAnimationFrame(reportCurrentHeading);
}
$('pane-wysiwyg').addEventListener('scroll', scheduleHeading, { passive: true });
$('pane-preview').addEventListener('scroll', scheduleHeading, { passive: true });

window.Editor = {
  load,
  setOptions,
  getMarkdown,
  command,
  undo,
  redo,
  showFind,
  revealAt,
  findNext,
  scrollToHeading,
  imageSaved,
  insertSnippet,
  beginPrint,
  endPrint,
  exportHTML,
  setMode,
  _state: S,
  _internals: { activate, kindOf, joinBlocks, deactivate },
};

if (window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    reportBackground();
    if (document.documentElement.dataset.theme === 'auto') {
      document.querySelectorAll('.mermaid-block').forEach((n) => {
        delete n.dataset.done;
        n.innerHTML = `<pre class="mermaid-src">${esc(n.dataset.src || '')}</pre>`;
      });
      renderMermaids(document.body);
    }
  };
  if (mq.addEventListener) mq.addEventListener('change', onChange);
}

document.addEventListener('keydown', (ev) => {
  if (!HOST && (ev.metaKey || ev.ctrlKey) && !ev.target.closest('#findbar') && ev.target === document.body) handleBrowserShortcut(ev);
});

loadText('');
resetHistory();
post({ type: 'ready' });
reportBackground();
