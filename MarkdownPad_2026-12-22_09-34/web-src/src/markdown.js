// Markdown 解析 / 渲染层：marked + KaTeX + highlight.js，纯函数，不依赖编辑器状态。
import { Marked } from 'marked';
import katex from 'katex';
import hljs from 'highlight.js/lib/common';

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 应用自己的容器 / 控件 id：标题 id 与它们重名会让 getElementById 和 CSS 的 #editor 等选择器串到标题上
const RESERVED_ID = /^(app|editor|source|preview|findbar|selfill|stylebar|pane-wysiwyg|pane-source|pane-preview|f-[a-z]+)$/;

export function slugify(t) {
  const id = String(t)
    .replace(/[*_`~\[\]]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
  return RESERVED_ID.test(id) ? 'h-' + id : id;
}

function renderMath(tex, display) {
  try {
    return katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: 'ignore',
      output: 'html',
    });
  } catch (e) {
    return `<code class="math-error">${esc(tex)}</code>`;
  }
}

// ---- marked 扩展：$$ 块公式、$ 行内公式 ----
const blockMath = {
  name: 'blockMath',
  level: 'block',
  start(src) {
    // 只有出现在行首的 $$ 才可能是公式块；段落中间的 $$ 不能让 marked 截断段落（否则 raw 会被塞入多余换行）
    const m = /(?:^|\n)\$\$/.exec(src);
    if (!m) return undefined;
    return m[0].charCodeAt(0) === 10 ? m.index + 1 : m.index;
  },
  tokenizer(src) {
    const m = /^\$\$[ \t]*\n?([\s\S]*?)\n?[ \t]*\$\$[ \t]*(?:\n|$)/.exec(src);
    if (m) return { type: 'blockMath', raw: m[0], text: m[1].trim() };
    return undefined;
  },
  renderer(tok) {
    return `<div class="math-block">${renderMath(tok.text, true)}</div>\n`;
  },
};

const inlineMath = {
  name: 'inlineMath',
  level: 'inline',
  start(src) {
    const i = src.indexOf('$');
    return i < 0 ? undefined : i;
  },
  tokenizer(src) {
    let m = /^\$\$([^\n]+?)\$\$/.exec(src);
    if (m) return { type: 'inlineMath', raw: m[0], text: m[1].trim(), display: true };
    m = /^\$(?!\s)((?:\\.|[^$\\\n])+?)\$(?!\d)/.exec(src);
    if (m && !/\s$/.test(m[1])) return { type: 'inlineMath', raw: m[0], text: m[1], display: false };
    return undefined;
  },
  renderer(tok) {
    return `<span class="math-inline">${renderMath(tok.text, !!tok.display)}</span>`;
  },
};

const md = new Marked({ gfm: true, breaks: true });
md.use({
  extensions: [blockMath, inlineMath],
  renderer: {
    code({ text, lang }) {
      const l = (lang || '').trim().split(/\s+/)[0].toLowerCase();
      if (l === 'mermaid') {
        return `<div class="mermaid-block" data-src="${esc(text)}"><pre class="mermaid-src">${esc(text)}</pre></div>\n`;
      }
      if (l === 'math' || l === 'latex' || l === 'tex') {
        return `<div class="math-block">${renderMath(text, true)}</div>\n`;
      }
      let html;
      if (l && hljs.getLanguage(l)) {
        try {
          html = hljs.highlight(text, { language: l, ignoreIllegals: true }).value;
        } catch (e) {
          html = esc(text);
        }
      } else {
        html = esc(text);
      }
      const label = l ? `<span class="code-lang">${esc(l)}</span>` : '';
      return `<pre class="code-block md-fences"><code class="hljs${l ? ' language-' + esc(l) : ''}">${html}</code>${label}</pre>\n`;
    },
    heading({ tokens, depth, text }) {
      const inner = this.parser.parseInline(tokens);
      return `<h${depth} id="${esc(slugify(text))}" class="md-end-block md-heading">${inner}</h${depth}>\n`;
    },
    paragraph({ tokens }) {
      return `<p class="md-end-block md-p">${this.parser.parseInline(tokens)}</p>\n`;
    },
  },
});

// ---- 安全：去掉脚本 / 事件属性 / javascript: 链接，style 只保留白名单属性 ----
const STYLE_OK = new Set([
  'color', 'background-color', 'background', 'font-size', 'font-family', 'font-weight', 'font-style',
  'font-variant', 'text-decoration', 'text-decoration-line', 'text-decoration-color', 'text-decoration-style',
  'text-underline-offset', 'text-shadow', 'text-transform', 'text-align', 'letter-spacing', 'word-spacing',
  'line-height', 'vertical-align', 'border-radius', 'padding', 'padding-left', 'padding-right', 'padding-top',
  'padding-bottom', 'margin', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom', 'width', 'height',
  'max-width', 'max-height', 'zoom', 'display', 'opacity', 'border', 'border-bottom', 'border-color', 'white-space',
]);

/** 清洗 style 属性值：只保留白名单属性，且值里不能出现 url() / expression / 花括号等。 */
export function cleanStyle(str) {
  const out = [];
  String(str || '').split(';').forEach((decl) => {
    const i = decl.indexOf(':');
    if (i < 0) return;
    const k = decl.slice(0, i).trim().toLowerCase();
    const v = decl.slice(i + 1).trim();
    if (!STYLE_OK.has(k) || !v) return;
    if (/url\s*\(|expression|javascript:|@import|[{}<>\\]|\/\*/i.test(v)) return;
    if (k === 'display' && !/^(inline|inline-block|block)$/i.test(v)) return;
    if (k === 'background' && !/^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-z]+)$/i.test(v)) return;
    out.push(k + ': ' + v);
  });
  return out.join('; ');
}

export function sanitize(html) {
  if (html.indexOf('<') < 0) return html;
  const t = document.createElement('template');
  t.innerHTML = html;
  t.content
    .querySelectorAll('script,iframe,object,embed,link,meta,base,form,style,frame,frameset')
    .forEach((n) => n.remove());
  t.content.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) {
      const n = a.name.toLowerCase();
      const bad =
        n.startsWith('on') ||
        n === 'srcdoc' ||
        ((n === 'href' || n === 'src' || n === 'xlink:href' || n === 'action' || n === 'formaction') &&
          /^\s*(javascript|vbscript):/i.test(a.value)) ||
        (n === 'src' && /^\s*data:text\/html/i.test(a.value));
      if (bad) { el.removeAttribute(a.name); continue; }
      if (n === 'style') {
        const c = cleanStyle(a.value);
        if (c) el.setAttribute('style', c);
        else el.removeAttribute('style');
      }
    }
  });
  return t.innerHTML;
}

// ---- 分块 ----
const FM_RE = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/;

function makeBlock(type, raw, sep, token) {
  return { type, raw, sep, token: token || null, committed: raw, html: null };
}

/**
 * 把整篇文档拆成顶层块。每个块保存自己的原文 raw 和其后的分隔空白 sep，
 * 未编辑的文档 joinBlocks 后与原文逐字一致（除统一的结尾换行）。
 */
export function lexDoc(text) {
  text = String(text).replace(/\r\n?/g, '\n');
  const blocks = [];
  let lead = '';
  let rest = text;

  const fm = FM_RE.exec(rest);
  if (fm) {
    const whole = fm[0];
    const tail = /\n*$/.exec(whole)[0];
    rest = rest.slice(whole.length);
    const extra = /^\n*/.exec(rest)[0];
    rest = rest.slice(extra.length);
    blocks.push(makeBlock('frontmatter', whole.slice(0, whole.length - tail.length), tail + extra, null));
  }

  const tokens = md.lexer(rest);
  for (const t of tokens) {
    if (t.type === 'space') {
      if (blocks.length) blocks[blocks.length - 1].sep += t.raw;
      else lead += t.raw;
      continue;
    }
    const tail = /\n*$/.exec(t.raw)[0];
    const raw = t.raw.slice(0, t.raw.length - tail.length);
    blocks.push(makeBlock(t.type, raw, tail, t));
  }
  // 多出来的空行 -> 一对一的空块（第一个空行是段落分隔，其余每行一个空段落）
  const out = [];
  if (/^\n+$/.test(lead)) {
    for (let j = 0; j < lead.length; j++) out.push(makeBlock('paragraph', '', '\n', null));
    lead = '';
  }
  blocks.forEach((b, i) => {
    out.push(b);
    if (i < blocks.length - 1 && /^\n+$/.test(b.sep) && b.sep.length > 2) {
      const k = b.sep.length;
      b.sep = '\n\n';
      for (let j = 0; j < k - 2; j++) out.push(makeBlock('paragraph', '', '\n', null));
    }
  });
  return { blocks: out, lead };
}

/**
 * 编辑后单个块重新分词。defsText 是文档里所有 [ref]: url 定义，
 * 附在后面一起解析，让引用式链接可以被正确渲染。
 */
export function lexBlock(raw, defsText) {
  const own = md.lexer(raw).filter((t) => t.type !== 'space');
  let toks = own;
  if (defsText && /\]\s*(\[|:)|\[[^\]]+\]/.test(raw)) {
    const withDefs = md.lexer(raw + '\n\n' + defsText).filter((t) => t.type !== 'space');
    toks = withDefs.slice(0, own.length);
  }
  if (!toks.length) return [makeBlock('paragraph', raw, raw === '' ? '\n' : '\n\n', null)];
  return toks.map((t, i) => {
    const tail = /\n*$/.exec(t.raw)[0];
    const r = toks.length === 1 ? raw : t.raw.slice(0, t.raw.length - tail.length);
    return makeBlock(t.type, r, '\n\n', t);
  });
}

export function emptyBlock() {
  return makeBlock('paragraph', '', '\n', null);
}

export function trimEndNL(s) {
  return s.replace(/\n+$/, '');
}

function normSep(sep) {
  return sep.indexOf('\n') >= 0 ? sep : '\n\n';
}

/** 拼回 Markdown，同时返回每个块在结果文本里的起始偏移（空块起点 = 当前位置）。 */
export function joinBlocks(blocks, lead) {
  let L = -1;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].raw !== '') { L = i; break; }
  }
  const starts = new Array(blocks.length).fill(0);
  if (L < 0) return { text: '', starts };
  let text = lead;
  for (let i = 0; i <= L; i++) {
    const b = blocks[i];
    starts[i] = text.length;
    text += trimEndNL(b.raw);
    if (b.raw === '') text += '\n';
    else text += i === L ? '\n' : normSep(b.sep);
  }
  for (let i = L + 1; i < blocks.length; i++) starts[i] = text.length;
  return { text, starts };
}

export function blockHTML(b) {
  if (b.html != null) return b.html;
  let html;
  if (b.type === 'frontmatter') html = `<pre class="front-matter md-meta-block">${esc(b.raw)}</pre>`;
  else if (b.type === 'def') html = `<div class="def-block">${esc(b.raw)}</div>`;
  else if (b.raw === '') html = '<p class="empty-p"><br></p>';
  else html = sanitize(b.token ? md.parser([b.token]) : md.parse(b.raw)).replace(/<table>/g, '<table class="md-table">');
  b.html = html;
  return html;
}

export function defsOf(blocks) {
  return blocks
    .filter((b) => b.type === 'def')
    .map((b) => b.raw)
    .join('\n');
}

export function outlineOf(blocks, starts) {
  const items = [];
  let n = 0;
  blocks.forEach((b, i) => {
    if (b.type === 'heading' && b.token) {
      items.push({ level: b.token.depth, text: b.token.text.replace(/[*_`~]/g, ''), index: i, offset: starts[i], n: n++ });
    }
  });
  return items;
}

export function computeStats(text) {
  const words = (text.match(/[㐀-䶿一-鿿぀-ヿ가-힯]|[A-Za-z0-9_'’-]+/g) || []).length;
  const chars = text.replace(/\s/g, '').length;
  return { words, chars };
}

// ---- 表格格式化（对齐竖线，CJK 按双倍宽度） ----
function dispWidth(s) {
  let w = 0;
  for (const ch of s) w += /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/.test(ch) ? 2 : 1;
  return w;
}

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') {
      cur += '\\|';
      i++;
    } else if (c === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

export function formatTable(raw) {
  const lines = raw.split('\n');
  if (lines.length < 2 || !lines.every((l) => l.trim().startsWith('|'))) return raw;
  const rows = lines.map(splitRow);
  if (!rows[1].every((c) => /^:?-{1,}:?$/.test(c))) return raw;
  const cols = Math.max(...rows.map((r) => r.length));
  const widths = new Array(cols).fill(3);
  rows.forEach((r, ri) => {
    if (ri === 1) return;
    for (let c = 0; c < cols; c++) widths[c] = Math.max(widths[c], dispWidth(r[c] || ''));
  });
  const out = rows.map((r, ri) => {
    const cells = [];
    for (let c = 0; c < cols; c++) {
      const cell = r[c] || '';
      if (ri === 1) {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        let d = '-'.repeat(widths[c]);
        if (left) d = ':' + d.slice(1);
        if (right) d = d.slice(0, -1) + ':';
        cells.push(d);
      } else {
        const pad = widths[c] - dispWidth(cell);
        const al = /^:?-+:?$/.test(rows[1][c] || '') ? rows[1][c] : '';
        if (al.startsWith(':') && al.endsWith(':')) {
          const l = Math.floor(pad / 2);
          cells.push(' '.repeat(l) + cell + ' '.repeat(pad - l));
        } else if (al.endsWith(':')) cells.push(' '.repeat(pad) + cell);
        else cells.push(cell + ' '.repeat(pad));
      }
    }
    return '| ' + cells.join(' | ') + ' |';
  });
  return out.join('\n');
}

export { md };
