// 常驻的“文字样式”工具栏：给选中的文字设置 字体 / 字号 / 颜色 / 高亮 / 粗斜体 / 下划线 / 删除线。
// Markdown 本身没有这类语法，这里用行内 HTML <span style="…"> 表示（Typora 等编辑器也认），导出 HTML / PDF 同样生效。
//
// 设计要点（避免“一行里堆满 HTML”）：
//  1) 编辑时样式标签永远隐藏（见 live.js），用户看到的只有带样式的文字本身；
//  2) 每次改样式都会把受影响的那一段“压平”：按字符算出最终样式，再把相同样式的连续字符合并成一个 span，
//     所以不会一层层嵌套，也不会留下空 span；
//  3) 只改用户刚动过的那一项（补丁），不会把工具栏上其它项连带写进去。
import { cleanStyle } from './markdown.js';

const PRESET_FONTS = [
  ['PingFang SC', '苹方'], ['Songti SC', '宋体'], ['Kaiti SC', '楷体'], ['Heiti SC', '黑体'],
  ['Yuanti SC', '圆体'], ['Xingkai SC', '行楷'], ['Hannotate SC', '手札体'], ['STFangsong', '仿宋'],
  ['Helvetica Neue', 'Helvetica Neue'], ['Georgia', 'Georgia'], ['Times New Roman', 'Times New Roman'],
  ['Menlo', 'Menlo（等宽）'], ['SF Mono', 'SF Mono（等宽）'],
];
const SWATCHES = ['#e03131', '#f08c00', '#2f9e44', '#1971c2', '#7048e8', '#c2255c', '#495057', '#868e96', '#000000', '#ffffff'];
const KNOWN = ['font-family', 'font-size', 'color', 'background-color', 'background', 'font-weight', 'font-style', 'text-decoration', 'text-decoration-line'];

let fontList = [];
let bar = null;
let host = null; // { getTA(): 当前正文字段, setValue(ta, v, a, b) }，由 editor.js 注入
let curTA = null;
let target = [0, 0];
let st = blank();

export function setFontList(list) {
  fontList = Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  if (bar) fillFonts();
}

// ---------- 样式对象 <-> style 字符串 ----------
function blank() {
  return { family: '', size: '', color: '', bg: '', bold: false, italic: false, underline: false, strike: false, extra: {} };
}

function parseState(str) {
  const o = {};
  cleanStyle(str).split(';').forEach((d) => {
    const i = d.indexOf(':');
    if (i > 0) o[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  });
  const s = blank();
  const dec = o['text-decoration'] || o['text-decoration-line'] || '';
  s.family = (o['font-family'] || '').split(',')[0].replace(/['"]/g, '').trim();
  s.size = parseFloat(o['font-size']) || '';
  s.color = o.color || '';
  s.bg = o['background-color'] || (/^(#|rgb|hsl)/i.test(o.background || '') ? o.background : '');
  s.bold = /^(bold|[6-9]00)$/.test(o['font-weight'] || '');
  s.italic = /italic|oblique/.test(o['font-style'] || '');
  s.underline = /underline/.test(dec);
  s.strike = /line-through/.test(dec);
  Object.keys(o).forEach((k) => {
    if (!KNOWN.includes(k)) s.extra[k] = o[k];
  });
  return s;
}

function buildStyle(o) {
  const p = [];
  if (o.family) p.push("font-family: '" + o.family.replace(/['"]/g, '') + "'");
  if (o.size) p.push('font-size: ' + o.size + 'px');
  if (o.color) p.push('color: ' + o.color);
  if (o.bg) p.push('background-color: ' + o.bg);
  if (o.bold) p.push('font-weight: 700');
  if (o.italic) p.push('font-style: italic');
  const dec = [o.underline && 'underline', o.strike && 'line-through'].filter(Boolean).join(' ');
  if (dec) p.push('text-decoration: ' + dec);
  Object.keys(o.extra || {}).sort().forEach((k) => p.push(k + ': ' + o.extra[k]));
  return cleanStyle(p.join('; '));
}

/** 外层 → 内层依次叠加（内层覆盖外层；粗体等开关一旦为真就保持为真） */
function mergeStack(stack) {
  const r = blank();
  stack.forEach((x) => {
    if (x.family) r.family = x.family;
    if (x.size) r.size = x.size;
    if (x.color) r.color = x.color;
    if (x.bg) r.bg = x.bg;
    r.bold = r.bold || x.bold;
    r.italic = r.italic || x.italic;
    r.underline = r.underline || x.underline;
    r.strike = r.strike || x.strike;
    Object.assign(r.extra, x.extra);
  });
  return r;
}

// ---------- 在文本里找 / 改 span ----------
const STYLE_TAG = /^<span style="[^"]*">$/i;

/** 所有成对的 <span>，只返回“只带 style 属性”的那些（其它 span 当普通文字，不碰） */
function stylePairs(v) {
  const re = /<span\b[^>]*>|<\/span>/gi;
  const stack = [];
  const pairs = [];
  let m;
  while ((m = re.exec(v))) {
    if (m[0][1] === '/') {
      const o = stack.pop();
      if (o && STYLE_TAG.test(o.tag)) pairs.push({ os: o.os, oe: o.oe, cs: m.index, ce: m.index + m[0].length, tag: o.tag });
    } else stack.push({ os: m.index, oe: m.index + m[0].length, tag: m[0] });
  }
  return pairs;
}

function styleAttr(tag) {
  return (/style="([^"]*)"/.exec(tag) || [])[1] || '';
}

/**
 * 解析 [s0, e0] 附近的样式结构：
 * 返回 { pairs, s, e, R0, R1, chars }，chars 是受影响区域里每个“文字字符”的最终样式（标签本身不算字符）。
 * 光标（s0 === e0）只有落在某个样式段里才有意义，此时选区取该段的全部文字；否则返回 null。
 */
function scan(v, s0, e0) {
  const pairs = stylePairs(v);
  // 选区端点若落在标签文字中间（隐藏标签时偶尔出现），挪到标签边缘
  const snap = (p, isStart) => {
    for (const t of pairs) {
      if (t.os < p && p < t.oe) return isStart ? t.oe : t.os;
      if (t.cs < p && p < t.ce) return isStart ? t.ce : t.cs;
    }
    return p;
  };
  let s = snap(s0, true);
  let e = snap(e0, false);
  if (e < s) e = s;
  if (s === e) {
    let best = null;
    for (const t of pairs) {
      if (s >= t.os && s <= t.ce && (!best || t.cs - t.oe < best.cs - best.oe)) best = t;
    }
    if (!best) return null;
    s = best.oe;
    e = best.cs;
  }
  // 受影响区域 = 选区 ∪ 与选区相交的最外层 span（整段取出来压平）
  const outer = pairs.filter((t) => !pairs.some((u) => u !== t && u.os <= t.os && t.ce <= u.ce));
  let R0 = s;
  let R1 = e;
  outer.forEach((t) => {
    if (t.os < e && t.ce > s) { R0 = Math.min(R0, t.os); R1 = Math.max(R1, t.ce); }
  });
  const opens = new Map(pairs.map((t) => [t.os, t]));
  const closes = new Map(pairs.map((t) => [t.cs, t]));
  const stack = [];
  const chars = [];
  for (let i = R0; i < R1;) {
    const o = opens.get(i);
    if (o) { stack.push(parseState(styleAttr(o.tag))); i = o.oe; continue; }
    const c = closes.get(i);
    if (c && stack.length) { stack.pop(); i = c.ce; continue; }
    chars.push({ ch: v[i], st: mergeStack(stack), src: i, sel: i >= s && i < e });
    i++;
  }
  return { pairs, s, e, R0, R1, chars };
}

/** 选中文字的“共同样式”：所有选中字符一致的项才显示，不一致的留空 */
function readState(v, s, e) {
  const sc = scan(v, s, e);
  if (!sc) return blank();
  const sel = sc.chars.filter((c) => c.sel);
  if (!sel.length) return blank();
  const r = Object.assign(blank(), sel[0].st);
  sel.forEach((c) => {
    ['family', 'size', 'color', 'bg'].forEach((k) => { if (c.st[k] !== r[k]) r[k] = ''; });
    ['bold', 'italic', 'underline', 'strike'].forEach((k) => { r[k] = r[k] && c.st[k]; });
  });
  return r;
}

/** 把补丁 patch 应用到选区，压平受影响区域后重新生成文本。返回 { v, s, e }；没有可改的文字返回 null。 */
function restyle(v, s0, e0, patch) {
  const sc = scan(v, s0, e0);
  if (!sc) return null;
  const sel = sc.chars.filter((c) => c.sel);
  if (!sel.length) return null;
  sc.chars.forEach((c) => {
    if (!c.sel) return;
    const n = Object.assign({}, c.st, { extra: Object.assign({}, c.st.extra) });
    Object.keys(patch).forEach((k) => { n[k] = patch[k]; });
    c.st = n;
  });
  const keys = sc.chars.map((c) => buildStyle(c.st));
  let out = '';
  let ns = -1;
  let ne = -1;
  for (let a = 0; a < sc.chars.length;) {
    let b = a;
    while (b < sc.chars.length && keys[b] === keys[a]) b++;
    const open = keys[a] ? '<span style="' + keys[a] + '">' : '';
    let textStart = out.length + open.length;
    let text = '';
    for (let k = a; k < b; k++) {
      if (sc.chars[k].sel) {
        if (ns < 0) ns = textStart + text.length;
        ne = textStart + text.length + 1;
      }
      text += sc.chars[k].ch;
    }
    out += open + text + (keys[a] ? '</span>' : '');
    a = b;
  }
  return { v: v.slice(0, sc.R0) + out + v.slice(sc.R1), s: sc.R0 + ns, e: sc.R0 + ne };
}

// ---------- 应用到正文 ----------
function field() {
  return curTA && curTA.isConnected ? curTA : host && host.getTA();
}

function flash(msg) {
  const h = q('.fb-hint');
  h.textContent = msg;
  h.classList.add('warn');
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { h.classList.remove('warn'); refreshHint(); }, 1800);
}

function applyPatch(patch) {
  const ta = field();
  if (!ta) { flash('请先点进正文'); return; }
  const r = restyle(ta.value, target[0], target[1], patch);
  if (!r) { flash('请先选中要设置样式的文字'); return; }
  host.setValue(ta, r.v, r.s, r.e);
  target = [r.s, r.e];
  st = readState(ta.value, r.s, r.e);
  syncControls();
  refreshHint();
}

/** 用下拉框 / 输入框改完之后，把焦点和选区还给正文，方便接着打字 */
function refocus() {
  const ta = field();
  if (!ta || document.activeElement === ta) return;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(target[0], target[1]);
}

// ---------- 工具栏 ----------
function q(sel) { return bar.querySelector(sel); }

function fillFonts() {
  const sel = q('.fb-font');
  const cur = st.family || '';
  sel.innerHTML = '';
  const add = (parent, val, label) => {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = label;
    parent.appendChild(o);
  };
  add(sel, '', '默认字体');
  PRESET_FONTS.forEach(([v, l]) => add(sel, v, l));
  if (fontList.length) {
    const g = document.createElement('optgroup');
    g.label = '已安装的全部字体';
    fontList.forEach((f) => add(g, f, f));
    sel.appendChild(g);
  }
  if (cur && !Array.from(sel.options).some((o) => o.value === cur)) add(sel, cur, cur);
  sel.value = cur;
}

function syncControls() {
  fillFonts();
  q('.fb-sz').value = st.size || '';
  q('.fb-color').value = /^#[0-9a-f]{6}$/i.test(st.color) ? st.color : '#000000';
  q('.fb-bg').value = /^#[0-9a-f]{6}$/i.test(st.bg) ? st.bg : '#fff3a3';
  q('.fb-color').classList.toggle('unset', !st.color);
  q('.fb-bg').classList.toggle('unset', !st.bg);
  ['bold', 'italic', 'underline', 'strike'].forEach((k) => q('[data-tg="' + k + '"]').classList.toggle('on', !!st[k]));
}

function refreshHint() {
  const ta = field();
  const has = ta && (target[0] !== target[1] || !!scan(ta.value, target[0], target[1]));
  q('.fb-hint').textContent = has ? '' : '选中文字后设置样式';
}

/** 选区变化时，把工具栏同步成“当前选中文字的样式”。焦点在工具栏控件上时不动（保持之前的选区）。 */
let syncRaf = 0;
function scheduleSync() {
  if (syncRaf || !bar || bar.hidden) return;
  syncRaf = requestAnimationFrame(() => {
    syncRaf = 0;
    const ta = host && host.getTA();
    if (!ta || document.activeElement !== ta) return;
    curTA = ta;
    target = [ta.selectionStart, ta.selectionEnd];
    st = readState(ta.value, target[0], target[1]);
    syncControls();
    refreshHint();
  });
}

function ensureBar() {
  if (bar) return;
  bar = document.createElement('div');
  bar.id = 'fmtbar';
  bar.hidden = true;
  bar.innerHTML =
    '<select class="fb-font" title="字体"></select>' +
    '<span class="fb-grp" title="字号"><input class="fb-sz" type="number" min="8" max="120" step="1" placeholder="字号"><span class="fb-u">px</span></span>' +
    '<button data-act="sz-" title="减小字号">A−</button><button data-act="sz+" title="增大字号">A+</button>' +
    '<i class="fb-sep"></i>' +
    '<label class="fb-grp" title="文字颜色">文字<input class="fb-color" type="color"></label><button data-clear="color" title="取消文字颜色">×</button>' +
    '<label class="fb-grp" title="高亮（背景色）">高亮<input class="fb-bg" type="color"></label><button data-clear="bg" title="取消高亮">×</button>' +
    '<span class="fb-sw"></span>' +
    '<i class="fb-sep"></i>' +
    '<button data-tg="bold" title="粗体"><b>B</b></button><button data-tg="italic" title="斜体"><i>I</i></button>' +
    '<button data-tg="underline" title="下划线"><u>U</u></button><button data-tg="strike" title="删除线"><s>S</s></button>' +
    '<i class="fb-sep"></i>' +
    '<button data-act="reset" title="清除选中文字的样式">清除样式</button>' +
    '<span class="fb-hint"></span>';
  const app = document.getElementById('app');
  app.parentNode.insertBefore(bar, app);
  const sw = q('.fb-sw');
  SWATCHES.forEach((c) => {
    const i = document.createElement('i');
    i.style.background = c;
    i.dataset.c = c;
    i.title = c;
    sw.appendChild(i);
  });
  syncControls();
  refreshHint();
  // 点按钮 / 色块时不要让正文失去焦点与选区；下拉框和输入框需要自己拿焦点
  bar.addEventListener('mousedown', (ev) => {
    if (!/^(INPUT|SELECT|OPTION)$/.test(ev.target.tagName)) ev.preventDefault();
  });
  q('.fb-font').addEventListener('change', (ev) => { applyPatch({ family: ev.target.value }); refocus(); });
  q('.fb-sz').addEventListener('change', (ev) => { applyPatch({ size: ev.target.value ? Number(ev.target.value) : '' }); refocus(); });
  q('.fb-sz').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); applyPatch({ size: ev.target.value ? Number(ev.target.value) : '' }); refocus(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); refocus(); }
  });
  q('.fb-color').addEventListener('input', (ev) => { applyPatch({ color: ev.target.value }); });
  q('.fb-bg').addEventListener('input', (ev) => { applyPatch({ bg: ev.target.value }); });
  bar.addEventListener('click', (ev) => {
    // 按钮里有 <b>/<i>/<u>/<s> 子元素，点到字母时 target 是子元素，要向上找带 data-* 的节点
    const t = ev.target.closest ? (ev.target.closest('[data-c],[data-tg],[data-clear],[data-act]') || ev.target) : ev.target;
    if (t.dataset.c) { applyPatch({ color: t.dataset.c }); return; }
    if (t.dataset.tg) { applyPatch({ [t.dataset.tg]: !st[t.dataset.tg] }); return; }
    if (t.dataset.clear) { applyPatch({ [t.dataset.clear]: '' }); return; }
    const act = t.dataset.act;
    if (act === 'sz+' || act === 'sz-') {
      const ta = field();
      const base = Number(st.size) || (ta ? parseFloat(getComputedStyle(ta).fontSize) : 0) || 17;
      applyPatch({ size: Math.max(8, Math.min(120, Math.round(base) + (act === 'sz+' ? 1 : -1))) });
    } else if (act === 'reset') {
      applyPatch(blank());
    }
  });
  ['selectionchange', 'keyup', 'mouseup', 'input', 'focusin'].forEach((ev) => document.addEventListener(ev, scheduleSync, true));
}

export function initFormatBar(h) {
  host = h;
  ensureBar();
}

export function setFormatBarVisible(v) {
  ensureBar();
  bar.hidden = !v;
  document.body.classList.toggle('has-fmtbar', !!v);
  if (v) scheduleSync();
}

export function setFormatBarInset(px) {
  ensureBar();
  document.documentElement.style.setProperty('--fmtbar-top', (Number(px) || 0) + 'px');
}

export function focusFormatBar() {
  ensureBar();
  if (bar.hidden) setFormatBarVisible(true);
  q('.fb-font').focus();
}
