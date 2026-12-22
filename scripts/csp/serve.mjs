// Uso: node scripts/csp/serve.mjs <pasta-do-build> [porta=4173]
// Servidor estático do app compilado que aplica os MESMOS cabeçalhos do vercel.json (inclusive a
// Content-Security-Policy-Report-Only), como a Vercel faz em produção. Rotas que não são arquivo caem no index.html
// (o app decide a tela). Só para testes locais.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const [dir, port = '4173'] = process.argv.slice(2)
if (!dir || !fs.existsSync(path.join(dir, 'index.html'))) { console.error('Uso: node scripts/csp/serve.mjs <pasta-do-build> [porta]'); process.exit(2) }
const root = path.resolve(dir)
const vercel = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
const headers = Object.fromEntries(vercel.headers.filter((h) => h.source === '/(.*)').flatMap((h) => h.headers).map((h) => [h.key, h.value]))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' }
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  let file = path.join(root, decodeURIComponent(url.pathname))
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(400); return res.end() }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html')
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
  fs.createReadStream(file).pipe(res)
}).listen(Number(port), '127.0.0.1', () => console.log(`servindo ${root} em http://localhost:${port} com os cabeçalhos do vercel.json`))
