// Builds www/index.html (standalone) and www/sw.js from the parts in src/.
// Also writes dist/kharcha-artifact.html, the variant for Claude artifacts (uses Google Fonts + the artifact db).
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = f => readFileSync(join(root, 'src', f), 'utf8');
const parts = readdirSync(join(root, 'src')).filter(f => /^\d\d[a-z]?-.*\.html$/.test(f)).sort();
const [first, ...rest] = parts.map(src);

// Part 01 begins with the artifact head (title, fonts links) and then the <style> block.
const styleAt = first.indexOf('<style>');
if (styleAt < 0) throw new Error('01-head-and-styles.html: <style> not found');
const styles = first.slice(styleAt);
const body = [styles, ...rest].join('');

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'kharcha-artifact.html'), [first, ...rest].join(''));

// Standalone: the head ends with </script>; our styles follow, then the body markup.
const cfg = JSON.stringify({ api: (process.env.KHARCHA_API_URL || '').trim().replace(/\/+$/, '') });
const html = src('head.standalone.html').replace('__KHARCHA_CFG__', cfg) + body.replace(/(<\/style>)/, '$1\n</head>\n<body>') + '\n</body>\n</html>\n';
writeFileSync(join(root, 'www', 'index.html'), html);

const shell = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png',
  ...readdirSync(join(root, 'www', 'fonts')).sort().map(f => 'fonts/' + f)];
const version = createHash('sha256').update(html).update(src('sw.template.js')).update(shell.join()).digest('hex').slice(0, 10);
writeFileSync(join(root, 'www', 'sw.js'), src('sw.template.js').replace('__VERSION__', version).replace('__SHELL__', JSON.stringify(shell, null, 1)));
console.log(`www/index.html ${(html.length / 1024).toFixed(1)} KB · sw cache kharcha-${version} · ${shell.length} files precached`);
