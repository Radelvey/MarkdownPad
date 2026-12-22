// 构建脚本：把 src/ 打包成 ../MarkdownPad/Resources/Web 下的静态资源。
// 用法：npm install && npm run build
import { cpSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../MarkdownPad/Resources/Web');
const extraNodePaths = (process.env.NODE_PATH || '').split(':').filter(Boolean);
const nodePaths = [join(here, 'node_modules'), ...extraNodePaths];

function pkgDir(name) {
  for (const base of nodePaths) {
    const p = join(base, name);
    if (existsSync(join(p, 'package.json'))) return p;
  }
  throw new Error(`找不到依赖 ${name}，请先运行 npm install`);
}

const esbuild = await import(pathToFileURL(join(pkgDir('esbuild'), 'lib/main.js')).href);
const build = esbuild.build;

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'vendor/fonts'), { recursive: true });

await build({
  entryPoints: [join(here, 'src/editor.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['safari16'],
  outfile: join(out, 'editor.js'),
  loader: { '.css': 'text' },
  nodePaths,
  legalComments: 'none',
  logLevel: 'info',
});

cpSync(join(here, 'src/index.html'), join(out, 'index.html'));

// KaTeX：只保留 woff2 字体
const katexDist = join(pkgDir('katex'), 'dist');
let kcss = readFileSync(join(katexDist, 'katex.min.css'), 'utf8');
kcss = kcss.replace(/,url\(fonts\/[^)]+\.woff\) format\("woff"\)/g, '').replace(/,url\(fonts\/[^)]+\.ttf\) format\("truetype"\)/g, '');
writeFileSync(join(out, 'vendor/katex.min.css'), kcss);
for (const f of readdirSync(join(katexDist, 'fonts'))) {
  if (f.endsWith('.woff2')) cpSync(join(katexDist, 'fonts', f), join(out, 'vendor/fonts', f));
}

// Mermaid：按需加载的独立脚本
cpSync(join(pkgDir('mermaid'), 'dist/mermaid.min.js'), join(out, 'vendor/mermaid.min.js'));
console.log('Web 资源已生成：', out);
