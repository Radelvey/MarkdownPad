// 把 Typora 主题 CSS 改写成能作用于本应用编辑区 / 预览区的 CSS。
// Typora 的主题以 #write 为正文根节点，代码块用 .md-fences；这里做选择器映射，
// 并把相对路径的 url(...) / @import 改写成基于主题所在目录的绝对地址（字体、图片）。

const UI_ONLY = /(CodeMirror|\.cm-|#typora|sidebar|file-tree|file-list|\.ty-|\.md-expand|megamenu|dropdown|\.modal|md-searchpanel|top-titlebar|#footer|#toc\b|outline-|\.pin-|\.context-menu|\.window-|\.mac-|\.windows-)/;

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
    .replace(/body\s*$/g, 'body');
  if (!/#write/.test(s)) {
    // 提高一点优先级：Typora 的 .md-fences 等裸类选择器要能压过本应用的 .md pre
    return [/^(html|body|:root|\*)/i.test(s) ? s : 'html ' + s];
  }
  const variants = [];
  // 直接子元素写法：#write > h1，在我们的结构里标题等位于 .blk 之内
  variants.push(s.replace(/#write\s*>\s*/g, '#editor .blk > ').replace(/#write/g, '#editor'));
  variants.push(s.replace(/#write/g, '#preview'));
  return variants;
}

function mapSelectors(prelude) {
  const out = [];
  splitTop(prelude, ',').forEach((sel) => mapSelector(sel).forEach((v) => out.push(v)));
  return out.join(',\n');
}

function mapBlocks(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const m = /^\s+/.exec(src.slice(i));
    if (m) { i += m[0].length; continue; }
    if (src[i] === '@') {
      const semi = src.indexOf(';', i);
      const br0 = src.indexOf('{', i);
      if (semi >= 0 && (br0 < 0 || semi < br0)) { out += src.slice(i, semi + 1) + '\n'; i = semi + 1; continue; }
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
      if (/^@(media|supports)/i.test(prelude)) out += prelude + '{' + mapBlocks(body) + '}\n';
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
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  css = rewriteUrls(css, base || '');
  return mapBlocks(css);
}
