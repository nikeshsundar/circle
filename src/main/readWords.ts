import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, desktopCapturer, screen, type NativeImage } from 'electron'
import type { Rect } from '../shared/geometry'

/** Small letters read better when they are bigger, up to what the reader takes. */
const LARGEST = 4000

/** By its full name, so that nothing else called powershell.exe is ever started. */
const POWERSHELL = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')

/** The picture of one part of the screen, in full sharpness. */
export async function photograph(rect: Rect): Promise<NativeImage | null> {
  const middle = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  const { id, bounds, scaleFactor } = screen.getDisplayNearestPoint(middle)
  const size = { width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor) }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
  // With one screen there is nothing to mix up. With more, no words are better
  // than words from another screen.
  const mine = sources.find((one) => one.display_id === String(id)) ?? (sources.length === 1 ? sources[0] : undefined)
  const whole = mine?.thumbnail
  if (!whole || whole.isEmpty()) return null
  const { width, height } = whole.getSize()
  const [sx, sy] = [width / bounds.width, height / bounds.height]
  const left = Math.max(0, Math.round((rect.x - bounds.x) * sx))
  const top = Math.max(0, Math.round((rect.y - bounds.y) * sy))
  const right = Math.min(width, Math.round((rect.x - bounds.x + rect.width) * sx))
  const bottom = Math.min(height, Math.round((rect.y - bounds.y + rect.height) * sy))
  if (right - left < 4 || bottom - top < 4) return null
  return whole.crop({ x: left, y: top, width: right - left, height: bottom - top })
}

/** The words in a picture, read by Windows itself. */
export async function readWords(picture: NativeImage): Promise<string> {
  const { width, height } = picture.getSize()
  const grow = Math.min(2, LARGEST / Math.max(width, height))
  const bigger = grow > 1 ? picture.resize({ width: Math.round(width * grow), quality: 'best' }) : picture
  const path = join(tmpdir(), `circe-${randomUUID()}.png`)
  const script = app.isPackaged ? join(process.resourcesPath, 'read.ps1') : join(app.getAppPath(), 'resources', 'read.ps1')
  try {
    await writeFile(path, bigger.toPNG())
    return await new Promise((done, fail) => {
      execFile(
        POWERSHELL,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Path', path],
        { windowsHide: true, timeout: 20_000, encoding: 'utf8' },
        (error, out) => (error ? fail(error) : done(out.replace(/\r\n/g, '\n').trim()))
      )
    })
  } finally {
    await rm(path, { force: true })
  }
}
