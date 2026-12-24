// Impulse Cloud, the server, on this website's own address (vercel.json says which paths).
import app from '../../cloud/src/index.js'

export default { fetch: (request) => app.fetch(request) }
