// 把 Typora 主题 CSS 改写成能作用于本应用编辑区 / 预览区的 CSS。
// Typora 的主题以 #write 为正文根节点；这里做选择器映射，把相对路径的 url(...) / @import 改写成
// 基于主题目录的绝对地址，并在导入主题期间整体停用应用自带的排版样式（见 editor.js 的 app-typo），
// 否则应用自带的 .md h1 / .md p 等规则比主题里的裸选择器（h1 / p / a …）优先级高，主题几乎不生效。

const UI_ONLY = /(CodeMirror|\.cm-|#typora|sidebar|file-tree|file-list|\.ty-|\.md-expand|megamenu|dropdown|\.modal|md-searchpanel|top-titlebar|#footer|#toc\b|outline-|\.pin-|\.context-menu|\.window-|\.mac-|\.windows-)/;

// 主题没写时的兜底排版（:where 让它的优先级为 0，主题里任何规则都能盖过）
const BASELINE = `
:where(.md) { max-width: 860px; margin: 0 auto; padding: 36px 40px 40vh; line-height: 1.6; }
:where(.md) :is(h1,h2,h3,h4,h5,h6) { line-height: 1.3; margin: 1.2em 0 .6em; font-weight: 650; }
:where(.md) h1 { font-size: 2em; } :where(.md) h2 { font-size: 1.6em; } :where(.md) h3 { font-size: 1.3em; }
:where(.md) h4 { font-size: 1.1em; } :where(.md) h5 { font-size: 1em; } :where(.md) h6 { font-size: .9em; }
:where(.md) p { margin: 0 0 1em; }
:where(.md) a { color: var(--accent); }
:where(.md) blockquote { margin: 0 0 1em; padding: 0 1em; border-left: 4px solid color-mix(in srgb, currentColor 30%, transparent); }
:where(.md) :is(ul, ol) { margin: 0 0 1em; padding-left: 2em; }
:where(.md) hr { border: 0; border-top: 2px solid color-mix(in srgb, currentColor 25%, transparent); margin: 1.6em 0; }
:where(.md) :is(th, td) { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding: .4em .8em; }
:where(.md) code { font-family: var(--mono); font-size: .9em; }
:where(.md) pre { margin: 0 0 1em; padding: .8em 1em; background: color-mix(in srgb, currentColor 7%, transparent); border-radius: 6px; line-height: 1.55; }
:where(.md) pre.front-matter { opacity: .75; }
`;

// 主题里的 code 规则（行内代码的背景 / 内边距 / 边框）会误伤代码块里的 code，放在最后纠正
const FIXUPS = `
#editor pre code, #preview pre code { background: none; padding: 0; border: 0; border-radius: 0; box-shadow: none; color: inherit; }
#editor .src, #editor .src * { text-indent: 0; }
`;

function rewriteUrls(css, base) {
  const fix = (u) => {
    u = u.trim();
    if (/^(data:|https?:|file:|blob:|#|\/)/i.test(u)) return u;
    return base + u.replace(/ /g, '%20');
  };
  css = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => 'url("' + fix(u) + '")');
  css = css.replace(/@import\s+(['"])([^'"]+)\1/g, (m, q, u) => '@import "' + fix(u) + '"');
  return css;
}

function splitTop(s, sep) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function mapSelector(sel) {
  sel = sel.trim();
  if (!sel || UI_ONLY.test(sel)) return [];
  let s = sel
    .replace(/\.md-task-list-item/g, '.task-list-item')
    .replace(/\.typora-export(-content|-show-outline)?/g, '')
    .trim();
  if (!s) return ['html'];
  if (!/#write/.test(s)) {
    return [/^(html|body|:root|\*)/i.test(s) ? s : 'html ' + s];
  }
  // 直接子元素写法：#write > h1，在我们的结构里标题等位于 .blk 之内
  return [
    s.replace(/#write\s*>\s*/g, '#editor .blk > ').replace(/#write/g, '#editor'),
    s.replace(/#write/g, '#preview'),
  ];
}

function mapSelectors(prelude) {
  const out = [];
  splitTop(prelude, ',').forEach((sel) => mapSelector(sel).forEach((v) => out.push(v)));
  return out.join(',\n');
}

function mapBlocks(src, imports) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const m = /^\s+/.exec(src.slice(i));
    if (m) { i += m[0].length; continue; }
    if (src[i] === '@') {
      const semi = src.indexOf(';', i);
      const br0 = src.indexOf('{', i);
      if (semi >= 0 && (br0 < 0 || semi < br0)) {
        const stmt = src.slice(i, semi + 1);
        // @import 必须出现在样式表最前面；@charset / @include-when-export 等一律丢弃
        if (/^@import\b/i.test(stmt) && imports) imports.push(stmt);
        i = semi + 1;
        continue;
      }
    }
    const br = src.indexOf('{', i);
    if (br < 0) break;
    let depth = 1;
    let j = br + 1;
    while (j < src.length && depth > 0) {
      const c = src[j];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      j++;
    }
    const prelude = src.slice(i, br).trim();
    const body = src.slice(br + 1, j - 1);
    if (prelude.startsWith('@')) {
      if (/^@(media|supports)/i.test(prelude)) out += prelude + '{' + mapBlocks(body, null) + '}\n';
      else out += prelude + '{' + body + '}\n';
    } else {
      const sel = mapSelectors(prelude);
      if (sel) out += sel + '{' + body + '}\n';
    }
    i = j;
  }
  return out;
}

export function transformTyporaCss(css, base) {
  css = css.replace(/^\uFEFF/, '').replace(/\/\*[\s\S]*?\*\//g, '');
  css = rewriteUrls(css, base || '');
  const imports = [];
  const body = mapBlocks(css, imports);
  return imports.join('\n') + '\n' + BASELINE + body + FIXUPS;
}
