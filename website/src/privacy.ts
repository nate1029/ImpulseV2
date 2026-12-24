import './styles/base.css'
import './lib/shell'
import { wireMarks } from './lib/mark'

wireMarks()
// The full policy lives with the server; its address is written down in vercel.json.
for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href$=".onrender.com/privacy/"]')) a.href = `${__CLOUD__}/privacy/`
