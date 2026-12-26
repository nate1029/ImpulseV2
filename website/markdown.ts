// ponytail: only the Markdown PRIVACY.md uses (headings, paragraphs, lists, one table).
const inline = (s: string) => s
  .replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/https:\/\/[^\s)]+[^\s).,]/g, '<a href="$&">$&</a>')

function block(text: string): string {
  const lines = text.split('\n')
  if (text.startsWith('# ')) return `<h1>${inline(text.slice(2))}</h1>`
  if (text.startsWith('## ')) return `<h2>${inline(text.slice(3))}</h2>`
  if (text.startsWith('- ')) return `<ul>${lines.map(l => `<li>${inline(l.replace(/^- /, ''))}</li>`).join('')}</ul>`
  if (text.startsWith('|')) {
    const cells = (l: string) => l.split('|').slice(1, -1).map(c => inline(c.trim()))
    const names = cells(lines[0])
    const rows = lines.slice(2).map(l => `<tr>${cells(l).map((c, i) => `<td data-label="${names[i]}">${c}</td>`).join('')}</tr>`)
    return `<table><tr>${names.map(n => `<th>${n}</th>`).join('')}</tr>${rows.join('')}</table>`
  }
  return `<p>${inline(text)}</p>`
}

export const toHtml = (markdown: string) => markdown.replace(/\r\n/g, '\n').trim().split(/\n{2,}/).map(block).join('\n')
