// Films Circe for the README, without showing anything on the screen.
//
//     npm run film
//
// Needs Chrome and Python with Pillow. Writes docs/readme/magic.webp.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'

const ROOT = resolve(import.meta.dirname, '../..')
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const OUT = resolve(process.argv[2] ?? join(ROOT, 'docs/readme/magic.webp'))
const PORT = 9688
if (!existsSync(CHROME)) throw new Error('Chrome not found. Set CHROME to where it is.')

const work = mkdtempSync(join(tmpdir(), 'circe-film-'))
mkdirSync(join(work, 'frames'))
const server = await createServer({ root: ROOT, configFile: false, logLevel: 'error', server: { hmr: false, port: 5188 } })
await server.listen()
const chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${join(work, 'profile')}`, `--remote-debugging-port=${PORT}`, '--window-size=1000,625', '--hide-scrollbars', '--mute-audio', 'about:blank'])

try {
  let page
  for (let i = 0; i < 100 && !page; i++) {
    await new Promise((done) => setTimeout(done, 200))
    page = await fetch(`http://127.0.0.1:${PORT}/json`).then(async (r) => (await r.json()).find((one) => one.type === 'page'), () => null)
  }
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done) => (socket.onopen = done))
  let count = 0
  const asked = new Map()
  socket.onmessage = ({ data }) => {
    const { id, method, params, result } = JSON.parse(data)
    if (method === 'Runtime.exceptionThrown') console.error('In the page:', params.exceptionDetails.exception?.description)
    asked.get(id)?.(result)
  }
  const send = (method, params = {}) => new Promise((done) => (asked.set(++count, done), socket.send(JSON.stringify({ id: count, method, params }))))
  const run = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 625, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: 'http://localhost:5188/scripts/film/index.html' })
  for (let i = 0; i < 150 && !(await run('window.filmReady === true')); i++) await new Promise((done) => setTimeout(done, 200))

  let taken = 0
  for (let more = true; more && taken < 900; taken++) {
    more = await run('next()')
    const { data } = await send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true })
    writeFileSync(join(work, 'frames', `${String(taken).padStart(4, '0')}.png`), Buffer.from(data, 'base64'))
  }
  console.log(`${taken} pictures, ${(taken / 20).toFixed(0)} seconds`)
  execFileSync('python', [join(ROOT, 'scripts/film/to-webp.py'), join(work, 'frames'), OUT], { stdio: 'inherit' })
} finally {
  chrome.kill()
  await server.close()
  await new Promise((done) => setTimeout(done, 500))
  if (process.env.KEEP) console.log('kept', work)
  else rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
process.exit(0)
