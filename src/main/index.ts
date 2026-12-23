import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BrowserWindow, Menu, Tray, app, clipboard, globalShortcut, ipcMain, nativeImage, screen } from 'electron'
import { asStrokes } from '../shared/bridge'
import type { Point, Rect } from '../shared/geometry'
import { isWhole, lastKey, notesFrom, settingsFrom, type Settings } from '../shared/keep'
import { World } from '../shared/world'
import { photograph, readWords } from './readWords'
import * as win from './win32'
import { WindowsDesktop } from './windowsDesktop'

const FAST_MS = 16
/** Nothing has moved for a while, so there is no need to look so often. */
const SLOW_MS = 50
const CALM_AFTER_MS = 1500
/** Let go sooner than this and it was a tap: drawing stays on until Esc. */
const TAP_MS = 280
/** While a key is down Windows repeats it, at most this far apart. */
const REPEAT_MS = 600

let world: World
let settings: Settings
let tray: Tray | null = null
const layers = new Map<number, BrowserWindow>()
const pending = new Set<number>()
/** Layers with the mouse over a note or a timer. */
const hovering = new Set<number>()
let drawing = false
let editing = false
let returnTo = 0
let sentVersion = -1
let sentFrame = ''
let movedAt = 0
let clock: NodeJS.Timeout | null = null

const file = (name: string): string => join(app.getPath('userData'), name)

function load(name: string): string {
  try {
    return readFileSync(file(name), 'utf8')
  } catch {
    return ''
  }
}

/** Written beside the old file first, so a crash halfway cannot lose the notes. */
function save(name: string, value: unknown): void {
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(file(`${name}.new`), JSON.stringify(value, null, 2))
    renameSync(file(`${name}.new`), file(name))
  } catch (error) {
    console.error(`Could not save ${name}`, error)
  }
}

/** Keeps a damaged file, which the next save would otherwise write over. */
function setAside(name: string): void {
  try {
    renameSync(file(name), file(`damaged-${Date.now()}-${name}`))
  } catch (error) {
    console.error(`Could not set ${name} aside`, error)
  }
}

const tell = (channel: string, ...args: unknown[]): void => {
  for (const layer of layers.values()) if (!layer.isDestroyed()) layer.webContents.send(channel, ...args)
}
const layerOf = (id: number): BrowserWindow | undefined =>
  [...layers.values()].find((one) => !one.isDestroyed() && one.webContents.id === id)

// ---- One see-through window per screen --------------------------------------

function openLayer(id: number, bounds: Rect): void {
  const layer = new BrowserWindow({
    ...bounds,
    title: 'Circe',
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      // Electron fetches its spelling dictionaries from the internet. Circe has no
      // business there.
      spellcheck: false,
      // The bell of a timer rings without anybody having clicked anything.
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  layers.set(id, layer)
  layer.setAlwaysOnTop(true, 'screen-saver')
  layer.setIgnoreMouseEvents(true)
  layer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  layer.webContents.on('will-navigate', (event) => event.preventDefault())
  layer.webContents.session.setPermissionRequestHandler((_contents, _what, answer) => answer(false))
  layer.once('ready-to-show', () => {
    layer.setBounds(bounds)
    layer.showInactive()
  })
  layer.on('closed', () => layers.get(id) === layer && layers.delete(id))
  const query = { x: String(bounds.x), y: String(bounds.y) }
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (dev && !app.isPackaged) void layer.loadURL(`${dev}?${new URLSearchParams(query)}`)
  else void layer.loadFile(join(__dirname, '../renderer/index.html'), { query })
}

function openLayers(): void {
  // The old layers take what was going on in them along.
  draw(false)
  editing = false
  for (const layer of layers.values()) layer.destroy()
  layers.clear()
  pending.clear()
  hovering.clear()
  watchEscape()
  for (const { id, bounds } of screen.getAllDisplays()) openLayer(id, bounds)
}

/** Clicks belong to whatever is underneath, unless there is something here to click. */
function setClicks(layer: BrowserWindow, catches: boolean): void {
  if (catches) layer.setIgnoreMouseEvents(false)
  // Watching the mouse costs a little on every move. Only with something to hit.
  else layer.setIgnoreMouseEvents(true, { forward: world.all().some((one) => one.kind === 'note' || one.kind === 'timer') })
}

// ---- Drawing ----------------------------------------------------------------

function draw(on: boolean): void {
  if (drawing === on) return
  drawing = on
  hovering.clear()
  for (const layer of layers.values()) {
    if (on) layer.setAlwaysOnTop(true, 'screen-saver')
    setClicks(layer, on)
  }
  tell('drawing', on, settings.hotkey.replace('Control', 'Ctrl'))
  watchEscape()
}

/** Esc is only taken from everybody else while there is something to stop. */
function watchEscape(): void {
  const wanted = drawing || pending.size > 0
  if (wanted === globalShortcut.isRegistered('Escape')) return
  if (!wanted) return globalShortcut.unregister('Escape')
  globalShortcut.register('Escape', () => {
    if (pending.size > 0) tell('cancel')
    else draw(false)
  })
}

/** Hold to draw while it is held. Tap to draw until it is tapped again. */
function hotkeyPressed(): void {
  // Windows says it again and again for as long as the key is down.
  if (holding) return
  const key = lastKey(settings.hotkey)
  const repeated = key === null && Date.now() - pressedAt < REPEAT_MS
  pressedAt = Date.now()
  if (repeated) return
  if (drawing) return draw(false)
  draw(true)
  if (key === null) return
  const began = Date.now()
  holding = true
  const check = setInterval(() => {
    if (win.isDown(key)) return
    clearInterval(check)
    holding = false
    if (Date.now() - began > TAP_MS) draw(false)
  }, 25)
}
let holding = false
let pressedAt = 0

async function copyWords(rect: Rect): Promise<void> {
  // Take the chalk out of the picture, or it gets read as well.
  for (const layer of layers.values()) layer.setContentProtection(true)
  let picture
  try {
    await new Promise((done) => setTimeout(done, 120))
    picture = await photograph(rect)
  } finally {
    for (const layer of layers.values()) layer.setContentProtection(false)
  }
  const words = picture ? await readWords(picture) : ''
  if (!words) return tell('say', 'I found no words in there')
  clipboard.writeText(words)
  const first = words.replace(/\s+/g, ' ')
  tell('say', `Copied: ${first.length > 60 ? `${first.slice(0, 59)}…` : first}`)
}

// ---- The clock --------------------------------------------------------------

function beat(): void {
  clock = null
  const now = Date.now()
  world.tick(now)
  if (sentVersion !== world.version) {
    sentVersion = world.version
    tell('things', world.all())
    if (!drawing) for (const layer of layers.values()) setClicks(layer, hovering.has(layer.webContents.id))
  }
  const frame = world.frame()
  const text = JSON.stringify(frame)
  if (text !== sentFrame) {
    sentFrame = text
    movedAt = now
    tell('frame', frame)
  }
  if (world.busy()) clock = setTimeout(beat, now - movedAt < CALM_AFTER_MS ? FAST_MS : SLOW_MS)
}

/** Starts watching again, if it had stopped because there was nothing to watch. */
function wake(): void {
  movedAt = Date.now()
  if (clock) clearTimeout(clock)
  beat()
}

// ---- Listening to the layers --------------------------------------------------

function listen(): void {
  const isPoint = (p: unknown): p is Point =>
    Number.isFinite((p as Point | null)?.x) && Number.isFinite((p as Point | null)?.y)

  ipcMain.handle('read', (_event, strokes: unknown) => world.read(asStrokes(strokes)))
  ipcMain.handle('cast', (_event, strokes: unknown) => {
    const { read, ...cast } = world.cast(asStrokes(strokes), Date.now())
    wake()
    if (read) {
      copyWords(read).catch((error: unknown) => {
        console.error('Could not read the screen', error)
        tell('say', 'Windows could not read that')
      })
    }
    return cast
  })
  ipcMain.on('pending', (event, is: unknown) => {
    if (is === true) pending.add(event.sender.id)
    else pending.delete(event.sender.id)
    watchEscape()
  })
  ipcMain.on('hover', (event, is: unknown) => {
    const layer = layerOf(event.sender.id)
    if (!layer || drawing) return
    if (is === true) hovering.add(event.sender.id)
    else hovering.delete(event.sender.id)
    setClicks(layer, is === true)
  })
  ipcMain.on('editing', (event, is: unknown) => {
    const layer = layerOf(event.sender.id)
    if (!layer || editing === (is === true)) return
    editing = is === true
    if (editing) {
      returnTo = win.inFront()
      layer.setFocusable(true)
      layer.focus()
    } else {
      const stillHere = layer.isFocused()
      layer.setFocusable(false)
      // Only when it was finished with Esc. A click elsewhere has chosen already.
      if (stillHere && returnTo && win.exists(returnTo)) win.bringToFront(returnTo)
    }
    layer.setSkipTaskbar(true)
    layer.setAlwaysOnTop(true, 'screen-saver')
  })
  ipcMain.on('write', (_event, id: unknown, text: unknown) => {
    if (typeof id === 'string' && typeof text === 'string') world.write(id, text.slice(0, 20_000))
  })
  ipcMain.on('shift', (_event, id: unknown, by: unknown) => {
    if (typeof id === 'string' && isPoint(by)) world.shift(id, by)
    wake()
  })
  ipcMain.on('remove', (_event, id: unknown) => {
    if (typeof id === 'string') world.remove(id)
    wake()
  })
  ipcMain.on('stop', () => draw(false))
  ipcMain.on('ready', () => {
    sentVersion = -1
    sentFrame = ''
    wake()
  })
}

function openTray(works: boolean): void {
  const icon = nativeImage.createFromPath(join(app.getAppPath(), 'resources/icon.png'))
  tray = new Tray(icon.resize({ width: 32, height: 32, quality: 'best' }))
  const key = settings.hotkey.replace('Control', 'Ctrl')
  tray.setToolTip(works ? `Circe: hold ${key} and draw` : `Circe: ${key} is taken by another program`)
  const menu = (): Menu =>
    Menu.buildFromTemplate([
      { label: works ? `Draw (${key})` : 'Draw', click: () => draw(true) },
      {
        label: 'Rub everything out',
        click: () => {
          world.clear()
          wake()
        }
      },
      { type: 'separator' },
      ...(app.isPackaged
        ? [
            {
              label: 'Start with Windows',
              type: 'checkbox' as const,
              checked: app.getLoginItemSettings().openAtLogin,
              click: (item: { checked: boolean }) => app.setLoginItemSettings({ openAtLogin: item.checked })
            }
          ]
        : []),
      { label: 'Quit', click: () => app.quit() }
    ])
  tray.setContextMenu(menu())
  tray.on('click', () => draw(!drawing))
}

// Nothing here goes online, so there is no need to go looking for a proxy.
app.commandLine.appendSwitch('no-proxy-server')

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // Starting it again is another way to say "I want to draw".
  app.on('second-instance', () => draw(true))
  app.on('window-all-closed', () => {})
  app.on('will-quit', () => globalShortcut.unregisterAll())
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    const written = load('settings.json')
    settings = settingsFrom(written)
    // Only when there is none. Somebody may be halfway through changing it.
    if (written === '') save('settings.json', settings)
    world = new World(new WindowsDesktop(), {
      saved: (notes) => save('notes.json', notes),
      rang: ({ centre }) => {
        const { id } = screen.getDisplayNearestPoint({ x: Math.round(centre.x), y: Math.round(centre.y) })
        layers.get(id)?.webContents.send('ring')
      }
    })
    const notes = load('notes.json')
    if (notes !== '' && !isWhole(notes)) setAside('notes.json')
    world.remember(notesFrom(notes))
    listen()
    openLayers()
    // Screens come and go in bursts of events. One new set of layers will do.
    let soon: NodeJS.Timeout | undefined
    const again = (): void => {
      clearTimeout(soon)
      soon = setTimeout(openLayers, 400)
    }
    screen.on('display-added', again)
    screen.on('display-removed', again)
    screen.on('display-metrics-changed', (_event, _display, changed) => {
      if (changed.includes('bounds') || changed.includes('scaleFactor')) again()
    })
    let works = false
    try {
      works = globalShortcut.register(settings.hotkey, hotkeyPressed)
    } catch {
      // Not a key Electron knows. Clicking the icon by the clock still works.
    }
    openTray(works)
  })
}
