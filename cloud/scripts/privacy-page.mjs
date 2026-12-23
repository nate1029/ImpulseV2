// Writes public/privacy/index.html from the repository's PRIVACY.md, so the
// server has a privacy page of its own (Google asks for one before an app can
// be published). Run it after changing PRIVACY.md: npm run privacy
import fs from 'node:fs';

const root = new URL('../../', import.meta.url);
const inline = (s) => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/https:\/\/[^\s)]+[^\s).,]/g, '<a href="$&">$&</a>');

// ponytail: only the Markdown PRIVACY.md uses (headings, paragraphs, lists, one table).
const block = (text) => {
  const lines = text.split('\n');
  if (text.startsWith('# ')) return `<h1>${inline(text.slice(2))}</h1>`;
  if (text.startsWith('## ')) return `<h2>${inline(text.slice(3))}</h2>`;
  if (text.startsWith('- ')) return `<ul>\n${lines.map((l) => `<li>${inline(l.replace(/^- /, ''))}</li>`).join('\n')}\n</ul>`;
  if (text.startsWith('|')) {
    const row = (l, tag) => `<tr>${l.split('|').slice(1, -1).map((c) => `<${tag}>${inline(c.trim())}</${tag}>`).join('')}</tr>`;
    return `<div class="scroll"><table>\n${row(lines[0], 'th')}\n${lines.slice(2).map((l) => row(l, 'td')).join('\n')}\n</table></div>`;
  }
  return `<p>${inline(text)}</p>`;
};

const markdown = fs.readFileSync(new URL('PRIVACY.md', root), 'utf8').replace(/\r\n/g, '\n').trim();
const html = `<!doctype html>
<!-- Made from PRIVACY.md by scripts/privacy-page.mjs; edit that file instead. -->
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Privacy · Impulse</title>
  <link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/impulse.css">
  <style>
    main { max-width: 760px; margin: 0 auto; padding: 48px 20px 80px; line-height: 1.6; overflow-wrap: anywhere; }
    h2 { margin: 36px 0 10px; } p, ul { margin: 12px 0; } ul { padding-left: 20px; } li { margin: 8px 0; }
    .scroll { overflow-x: auto; } table { min-width: 640px; border-collapse: collapse; overflow-wrap: normal; }
    th, td { padding: 10px 12px 10px 0; text-align: left; vertical-align: top; border-bottom: 1px solid #8884; }
  </style>
</head>
<body>
<main>
${markdown.split(/\n{2,}/).map(block).join('\n')}
</main>
</body>
</html>
`;
fs.mkdirSync(new URL('cloud/public/privacy/', root), { recursive: true });
fs.writeFileSync(new URL('cloud/public/privacy/index.html', root), html);
